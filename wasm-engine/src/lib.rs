use std::cell::UnsafeCell;

// ============================================================================
// Single-threaded WASM state cell (zero warnings, zero allocation at runtime)
// ============================================================================
struct WasmCell<T>(UnsafeCell<T>);
unsafe impl<T> Sync for WasmCell<T> {}

impl<T> WasmCell<T> {
    const fn new(val: T) -> Self {
        Self(UnsafeCell::new(val))
    }
    #[inline]
    #[allow(clippy::mut_from_ref)]
    unsafe fn get_mut(&self) -> &mut T {
        &mut *self.0.get()
    }
}

// ============================================================================
// PRNG (Xorshift32) — deterministic, fast, zero dependencies
// ============================================================================
struct Rng {
    state: u32,
}

impl Rng {
    const fn new(seed: u32) -> Self {
        Self { state: seed }
    }
    #[inline]
    fn next_u32(&mut self) -> u32 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.state = x;
        x
    }
    #[inline]
    fn next_f32(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 * (1.0 / 16_777_216.0)
    }
    #[inline]
    fn range(&mut self, min: f32, max: f32) -> f32 {
        min + (max - min) * self.next_f32()
    }
}

static RNG: WasmCell<Rng> = WasmCell::new(Rng::new(0xC0FF_EE42));

#[no_mangle]
pub extern "C" fn seed_rng(seed: u32) {
    unsafe {
        RNG.get_mut().state = if seed == 0 { 0x9E37_79B9 } else { seed };
    }
}

// ============================================================================
// 1. REAL-TIME YIN PITCH DETECTION & AUDIO DSP
// ============================================================================
const MAX_AUDIO_LEN: usize = 2048;
const MAX_TAU: usize = 700;

struct AudioState {
    input: [f32; MAX_AUDIO_LEN],
    diff: [f32; MAX_TAU],
    cmnd: [f32; MAX_TAU],
    // [0]=rms, [1]=peak, [2]=pitch_hz, [3]=confidence, [4]=midi_note, [5]=cents_off
    out: [f32; 6],
    smooth_hz: f32,
}

static AUDIO: WasmCell<AudioState> = WasmCell::new(AudioState {
    input: [0.0; MAX_AUDIO_LEN],
    diff: [0.0; MAX_TAU],
    cmnd: [0.0; MAX_TAU],
    out: [0.0; 6],
    smooth_hz: 0.0,
});

#[no_mangle]
pub extern "C" fn audio_buf_ptr() -> *mut f32 {
    unsafe { AUDIO.get_mut().input.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn audio_buf_len() -> usize {
    MAX_AUDIO_LEN
}

#[no_mangle]
pub extern "C" fn audio_out_ptr() -> *const f32 {
    unsafe { AUDIO.get_mut().out.as_ptr() }
}

#[no_mangle]
pub extern "C" fn reset_audio() {
    unsafe {
        let a = AUDIO.get_mut();
        a.smooth_hz = 0.0;
        a.out = [0.0; 6];
    }
}

/// Runs RMS + Peak + authentic YIN pitch detection with parabolic interpolation.
#[no_mangle]
pub extern "C" fn analyze_audio(raw_len: usize, sample_rate: f32) -> f32 {
    unsafe {
        let a = AUDIO.get_mut();
        let len = raw_len.min(MAX_AUDIO_LEN);
        if len < 256 || sample_rate <= 8000.0 {
            a.out = [0.0; 6];
            return 0.0;
        }

        // 1. RMS & Peak
        let mut sum_sq: f32 = 0.0;
        let mut peak: f32 = 0.0;
        for i in 0..len {
            let s = a.input[i];
            sum_sq += s * s;
            let abs = s.abs();
            if abs > peak {
                peak = abs;
            }
        }
        let rms = (sum_sq / len as f32).sqrt();
        a.out[0] = rms;
        a.out[1] = peak;

        // Noise gate so room noise doesn't trigger wild notes
        if rms < 0.018 {
            a.smooth_hz *= 0.75;
            if a.smooth_hz < 40.0 {
                a.smooth_hz = 0.0;
            }
            a.out[2] = 0.0;
            a.out[3] = 0.0;
            a.out[4] = 0.0;
            a.out[5] = 0.0;
            return 0.0;
        }

        // 2. YIN difference function over human vocal range (~75 Hz .. ~1050 Hz)
        let half = len / 2;
        let min_tau = ((sample_rate / 1050.0) as usize).max(16);
        let max_tau = ((sample_rate / 75.0) as usize).min(half - 1).min(MAX_TAU - 1);

        if max_tau <= min_tau + 4 {
            a.out[2] = 0.0;
            a.out[3] = 0.0;
            return 0.0;
        }

        a.diff[0] = 0.0;
        a.cmnd[0] = 1.0;
        let mut running_sum: f32 = 0.0;

        for tau in 1..=max_tau {
            let mut d: f32 = 0.0;
            // Stride by 2 on large windows for extra speed while preserving vocal accuracy
            let step = if half > 768 { 2 } else { 1 };
            let mut i = 0;
            while i < half {
                let delta = a.input[i] - a.input[i + tau];
                d += delta * delta;
                i += step;
            }
            a.diff[tau] = d;
            running_sum += d;
            a.cmnd[tau] = if running_sum > 1e-9 {
                d * (tau as f32) / running_sum
            } else {
                1.0
            };
        }

        // 3. Absolute threshold search (first local minimum below threshold)
        const THRESHOLD: f32 = 0.18;
        let mut best_tau: usize = 0;
        let mut tau = min_tau;
        while tau < max_tau {
            if a.cmnd[tau] < THRESHOLD {
                while tau + 1 < max_tau && a.cmnd[tau + 1] < a.cmnd[tau] {
                    tau += 1;
                }
                best_tau = tau;
                break;
            }
            tau += 1;
        }

        // Fallback: global minimum if moderately pitched
        if best_tau == 0 {
            let mut min_val = 0.35_f32;
            for t in min_tau..max_tau {
                if a.cmnd[t] < min_val {
                    min_val = a.cmnd[t];
                    best_tau = t;
                }
            }
        }

        if best_tau == 0 {
            a.out[2] = 0.0;
            a.out[3] = 0.0;
            a.out[4] = 0.0;
            a.out[5] = 0.0;
            return 0.0;
        }

        // 4. Parabolic interpolation around best_tau
        let refined_tau = if best_tau > 1 && best_tau + 1 < max_tau {
            let s0 = a.cmnd[best_tau - 1];
            let s1 = a.cmnd[best_tau];
            let s2 = a.cmnd[best_tau + 1];
            let denom = 2.0 * s1 - s2 - s0;
            if denom.abs() > 1e-6 {
                best_tau as f32 + (s2 - s0) / (2.0 * denom)
            } else {
                best_tau as f32
            }
        } else {
            best_tau as f32
        };

        let raw_hz = sample_rate / refined_tau;
        let confidence = (1.0 - a.cmnd[best_tau]).clamp(0.0, 1.0);

        if !(75.0..=1100.0).contains(&raw_hz) || confidence < 0.55 {
            a.out[2] = 0.0;
            a.out[3] = 0.0;
            a.out[4] = 0.0;
            a.out[5] = 0.0;
            return 0.0;
        }

        // Light median/EMA smoothing to keep the pitch ribbon silky
        if a.smooth_hz > 50.0 && (raw_hz - a.smooth_hz).abs() / a.smooth_hz < 0.25 {
            a.smooth_hz = a.smooth_hz * 0.55 + raw_hz * 0.45;
        } else {
            a.smooth_hz = raw_hz;
        }

        let hz = a.smooth_hz;
        let midi = 69.0 + 12.0 * (hz / 440.0).log2();
        let nearest = midi.round();
        let cents = (midi - nearest) * 100.0;

        a.out[2] = hz;
        a.out[3] = confidence;
        a.out[4] = midi;
        a.out[5] = cents;
        hz
    }
}

// ============================================================================
// 2. 32-BAND NEON SPECTRUM EQUALIZER PHYSICS
// ============================================================================
const NUM_BARS: usize = 32;
const FREQ_BINS: usize = 64;

struct SpectrumState {
    freq_in: [u8; FREQ_BINS],
    bars: [f32; NUM_BARS],
    peaks: [f32; NUM_BARS],
    peak_vel: [f32; NUM_BARS],
    time: f32,
}

static SPECTRUM: WasmCell<SpectrumState> = WasmCell::new(SpectrumState {
    freq_in: [0; FREQ_BINS],
    bars: [0.0; NUM_BARS],
    peaks: [0.0; NUM_BARS],
    peak_vel: [0.0; NUM_BARS],
    time: 0.0,
});

#[no_mangle]
pub extern "C" fn freq_in_ptr() -> *mut u8 {
    unsafe { SPECTRUM.get_mut().freq_in.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn bars_ptr() -> *const f32 {
    unsafe { SPECTRUM.get_mut().bars.as_ptr() }
}

#[no_mangle]
pub extern "C" fn peaks_ptr() -> *const f32 {
    unsafe { SPECTRUM.get_mut().peaks.as_ptr() }
}

#[no_mangle]
pub extern "C" fn update_spectrum(dt_raw: f32, mic_active: u32, hype: f32) {
    let dt = dt_raw.clamp(0.001, 0.05);
    unsafe {
        let s = SPECTRUM.get_mut();
        s.time += dt;
        let t = s.time;

        for i in 0..NUM_BARS {
            let target = if mic_active != 0 {
                // Mirror-weighted mapping across vocal frequency bins
                let b0 = s.freq_in[(i * 2).min(FREQ_BINS - 1)] as f32 / 255.0;
                let b1 = s.freq_in[(i * 2 + 1).min(FREQ_BINS - 1)] as f32 / 255.0;
                let raw = (b0 * 0.65 + b1 * 0.35).powf(0.85);
                // Add subtle stage shimmer so quiet bars still pulse gently
                let floor = 0.04 + 0.025 * (t * 3.5 + i as f32 * 0.45).sin().abs();
                (raw * (1.0 + hype * 0.25)).max(floor).min(1.0)
            } else {
                // Ambient live-show wave when running in Jury / No-Mic mode
                let fi = i as f32;
                let center_weight = 1.0 - ((fi - 15.5).abs() / 18.0).powf(1.3);
                let wave = 0.5
                    + 0.32 * (t * 4.2 + fi * 0.38).sin()
                    + 0.18 * (t * 7.1 - fi * 0.62).cos();
                (wave * center_weight * 0.72 + 0.08).clamp(0.06, 0.92)
            };

            // Snappy rise, smooth decay
            let cur = s.bars[i];
            let next = if target > cur {
                cur + (target - cur) * (dt * 24.0).min(1.0)
            } else {
                cur + (target - cur) * (dt * 8.5).min(1.0)
            };
            s.bars[i] = next;

            // Peak-hold cap with gravity
            if next >= s.peaks[i] {
                s.peaks[i] = next;
                s.peak_vel[i] = 0.0;
            } else {
                s.peak_vel[i] += dt * 1.45;
                s.peaks[i] = (s.peaks[i] - s.peak_vel[i] * dt).max(next);
            }
        }
    }
}

// ============================================================================
// 3. 1,200-PARTICLE 2D PHYSICS ENGINE (CONFETTI, EMBERS, STARBURSTS)
// ============================================================================
const MAX_PARTICLES: usize = 1200;
const P_STRIDE: usize = 10;
// Layout per particle:
// [0]=x, [1]=y, [2]=vx, [3]=vy, [4]=size, [5]=angle, [6]=v_angle, [7]=life, [8]=max_life, [9]=style
// style = color_idx * 4 + shape (0=ribbon, 1=circle spark, 2=star, 3=rising ember)

struct ParticlePool {
    data: [f32; MAX_PARTICLES * P_STRIDE],
    count: usize,
}

static PARTICLES: WasmCell<ParticlePool> = WasmCell::new(ParticlePool {
    data: [0.0; MAX_PARTICLES * P_STRIDE],
    count: 0,
});

#[no_mangle]
pub extern "C" fn particles_ptr() -> *const f32 {
    unsafe { PARTICLES.get_mut().data.as_ptr() }
}

#[no_mangle]
pub extern "C" fn particle_stride() -> usize {
    P_STRIDE
}

#[no_mangle]
pub extern "C" fn particle_count() -> usize {
    unsafe { PARTICLES.get_mut().count }
}

#[no_mangle]
pub extern "C" fn clear_particles() {
    unsafe {
        PARTICLES.get_mut().count = 0;
    }
}

#[inline]
unsafe fn push_particle(
    p: &mut ParticlePool,
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    size: f32,
    angle: f32,
    v_angle: f32,
    max_life: f32,
    color_idx: u32,
    shape: u32,
) {
    let slot = if p.count < MAX_PARTICLES {
        let idx = p.count;
        p.count += 1;
        idx
    } else {
        (RNG.get_mut().next_u32() as usize) % MAX_PARTICLES
    };
    let o = slot * P_STRIDE;
    p.data[o] = x;
    p.data[o + 1] = y;
    p.data[o + 2] = vx;
    p.data[o + 3] = vy;
    p.data[o + 4] = size;
    p.data[o + 5] = angle;
    p.data[o + 6] = v_angle;
    p.data[o + 7] = max_life;
    p.data[o + 8] = max_life;
    p.data[o + 9] = (color_idx * 4 + (shape & 3)) as f32;
}

/// mode: 0 = confetti explosion, 1 = fire embers (rising), 2 = neon starburst, 3 = side cannon
#[no_mangle]
pub extern "C" fn spawn_burst(x: f32, y: f32, count: u32, mode: u32, dir_x: f32) {
    unsafe {
        let p = PARTICLES.get_mut();
        let rng = RNG.get_mut();
        let n = count.min(350);

        for _ in 0..n {
            match mode {
                0 => {
                    // Confetti ribbon fountain
                    let ang = rng.range(-2.65, -0.49);
                    let spd = rng.range(260.0, 760.0);
                    let vx = ang.cos() * spd + dir_x * rng.range(60.0, 220.0);
                    let vy = ang.sin() * spd;
                    let size = rng.range(6.0, 13.0);
                    let color = rng.next_u32() % 8;
                    let shape = if rng.next_f32() < 0.78 { 0 } else { 2 };
                    push_particle(
                        p,
                        x + rng.range(-12.0, 12.0),
                        y + rng.range(-12.0, 12.0),
                        vx,
                        vy,
                        size,
                        rng.range(0.0, 6.28),
                        rng.range(-11.0, 11.0),
                        rng.range(2.2, 4.0),
                        color,
                        shape,
                    );
                }
                1 => {
                    // Rising fire embers / hype sparks
                    let vx = rng.range(-55.0, 55.0);
                    let vy = rng.range(-220.0, -70.0);
                    let size = rng.range(3.0, 7.5);
                    let color = rng.next_u32() % 3; // warm rose / orange / gold palette
                    push_particle(
                        p,
                        x + rng.range(-30.0, 30.0),
                        y + rng.range(-6.0, 6.0),
                        vx,
                        vy,
                        size,
                        0.0,
                        rng.range(-4.0, 4.0),
                        rng.range(0.65, 1.5),
                        color,
                        3,
                    );
                }
                2 => {
                    // 360-degree neon starburst
                    let ang = rng.range(0.0, 6.283_185);
                    let spd = rng.range(120.0, 540.0);
                    let color = rng.next_u32() % 8;
                    let shape = if rng.next_f32() < 0.5 { 2 } else { 1 };
                    push_particle(
                        p,
                        x,
                        y,
                        ang.cos() * spd,
                        ang.sin() * spd,
                        rng.range(4.0, 10.0),
                        ang,
                        rng.range(-8.0, 8.0),
                        rng.range(0.8, 1.8),
                        color,
                        shape,
                    );
                }
                _ => {
                    // Side confetti cannon aimed inward & upward
                    let base_ang = if dir_x >= 0.0 { -0.95 } else { -2.19 };
                    let ang = base_ang + rng.range(-0.42, 0.42);
                    let spd = rng.range(420.0, 960.0);
                    let color = rng.next_u32() % 8;
                    let shape = if rng.next_f32() < 0.82 { 0 } else { 2 };
                    push_particle(
                        p,
                        x,
                        y,
                        ang.cos() * spd,
                        ang.sin() * spd,
                        rng.range(7.0, 14.0),
                        rng.range(0.0, 6.28),
                        rng.range(-12.0, 12.0),
                        rng.range(2.6, 4.5),
                        color,
                        shape,
                    );
                }
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn step_particles(dt_raw: f32, width: f32, height: f32) -> usize {
    let dt = dt_raw.clamp(0.001, 0.05);
    unsafe {
        let p = PARTICLES.get_mut();
        let mut i = 0;

        while i < p.count {
            let o = i * P_STRIDE;
            let life = p.data[o + 7] - dt;
            let shape = (p.data[o + 9] as u32) & 3;

            let mut x = p.data[o];
            let mut y = p.data[o + 1];
            let mut vx = p.data[o + 2];
            let mut vy = p.data[o + 3];
            let angle = p.data[o + 5] + p.data[o + 6] * dt;

            if shape == 3 {
                // Rising ember: slight swirl + negative gravity
                vx += (angle * 3.0).sin() * 90.0 * dt;
                vy -= 65.0 * dt;
                vx *= 1.0 - 0.9 * dt;
            } else if shape == 0 {
                // Confetti ribbon: gravity + air drag + horizontal flutter
                vy += 520.0 * dt;
                vx += (angle * 2.2).cos() * 140.0 * dt;
                let drag = (1.0 - 1.35 * dt).max(0.8);
                vx *= drag;
                vy *= (1.0 - 0.55 * dt).max(0.85);
            } else {
                // Spark / star
                vy += 380.0 * dt;
                let drag = (1.0 - 1.8 * dt).max(0.75);
                vx *= drag;
                vy *= drag;
            }

            x += vx * dt;
            y += vy * dt;

            let out_of_bounds = y > height + 80.0 || x < -100.0 || x > width + 100.0 || y < -160.0;
            if life <= 0.0 || out_of_bounds {
                // Swap-remove for O(1) compaction
                let last = p.count - 1;
                if i != last {
                    let lo = last * P_STRIDE;
                    for k in 0..P_STRIDE {
                        p.data[o + k] = p.data[lo + k];
                    }
                }
                p.count -= 1;
            } else {
                p.data[o] = x;
                p.data[o + 1] = y;
                p.data[o + 2] = vx;
                p.data[o + 3] = vy;
                p.data[o + 5] = angle;
                p.data[o + 7] = life;
                i += 1;
            }
        }

        p.count
    }
}

// ============================================================================
// 4. ROULETTE REEL KINEMATICS (CS:GO / ARCADE SMOOTH DECELERATION)
// ============================================================================
struct RouletteState {
    active: bool,
    elapsed: f32,
    duration: f32,
    start_pos: f32,
    target_pos: f32,
    pos: f32,
    vel_norm: f32,
    stride: f32,
    last_tick_idx: i32,
}

static ROULETTE: WasmCell<RouletteState> = WasmCell::new(RouletteState {
    active: false,
    elapsed: 0.0,
    duration: 3.4,
    start_pos: 0.0,
    target_pos: 0.0,
    pos: 0.0,
    vel_norm: 0.0,
    stride: 220.0,
    last_tick_idx: 0,
});

#[no_mangle]
pub extern "C" fn roulette_start(
    start_pos: f32,
    target_pos: f32,
    stride: f32,
    duration_sec: f32,
) {
    unsafe {
        let r = ROULETTE.get_mut();
        r.active = true;
        r.elapsed = 0.0;
        r.duration = duration_sec.clamp(0.8, 8.0);
        r.start_pos = start_pos;
        r.target_pos = target_pos;
        r.pos = start_pos;
        r.vel_norm = 1.0;
        r.stride = stride.max(10.0);
        r.last_tick_idx = (start_pos / r.stride).floor() as i32;
    }
}

/// Returns: 0 = moving (no tick), 1 = crossed card boundary (play tick!), 2 = just landed!
#[no_mangle]
pub extern "C" fn roulette_step(dt_raw: f32) -> u32 {
    let dt = dt_raw.clamp(0.001, 0.05);
    unsafe {
        let r = ROULETTE.get_mut();
        if !r.active {
            return 0;
        }
        r.elapsed += dt;
        let t = (r.elapsed / r.duration).clamp(0.0, 1.0);

        // Quintic ease-out: explosive launch, agonizingly dramatic slow stop
        let inv = 1.0 - t;
        let ease = 1.0 - inv * inv * inv * inv * inv;
        r.vel_norm = inv * inv * inv * inv;
        r.pos = r.start_pos + (r.target_pos - r.start_pos) * ease;

        if t >= 1.0 {
            r.pos = r.target_pos;
            r.vel_norm = 0.0;
            r.active = false;
            return 2;
        }

        let tick_idx = (r.pos / r.stride).floor() as i32;
        if tick_idx != r.last_tick_idx {
            r.last_tick_idx = tick_idx;
            return 1;
        }

        0
    }
}

#[no_mangle]
pub extern "C" fn roulette_position() -> f32 {
    unsafe { ROULETTE.get_mut().pos }
}

#[no_mangle]
pub extern "C" fn roulette_velocity() -> f32 {
    unsafe { ROULETTE.get_mut().vel_norm }
}

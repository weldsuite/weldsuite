//! DeepFilterNet3 noise suppression for the browser, behind a plain C ABI.
//!
//! All the signal processing is upstream libDF's (`df::tract::DfTract`): the
//! STFT, the ERB and complex features, the encoder and the two decoders
//! (ONNX, run by tract), deep filtering and the inverse STFT. This crate only
//! gives the worker (`src/deepfilter-worker.ts`) a handle to it. There is no
//! wasm-bindgen: the worker instantiates the module with no imports, writes a
//! 480-sample frame (10 ms at 48 kHz) into the input buffer, calls
//! `df_process` and reads the output buffer.
//!
//! A panic aborts (`panic = "abort"`), which the worker sees as a trap.

use df::tract::{DfParams, DfTract, RuntimeParams};
use ndarray::{ArrayView2, ArrayViewMut2};

/// One microphone's denoiser and the frame buffers the worker reads and writes.
pub struct Denoiser {
    model: DfTract,
    input: Vec<f32>,
    output: Vec<f32>,
}

/// Local-SNR thresholds (dB) of upstream's `deep-filter` CLI: below the
/// minimum a frame is taken for noise only and silenced; above the maxima the
/// ERB and deep-filter decoders are skipped as the frame is clean already.
/// libDF's `RuntimeParams::default()` has -10 / 30 / 20, which at a 0 dB SNR
/// silences quiet speech: on upstream's own `noisy_snr0.wav` it scored
/// 6.7 dB SI-SDR against the CLI's 20.0.
const MIN_DB_THRESH: f32 = -15.0;
const MAX_DB_ERB_THRESH: f32 = 35.0;
const MAX_DB_DF_THRESH: f32 = 35.0;

/// Builds a denoiser with the embedded DeepFilterNet3 model, set up as
/// upstream's CLI runs it. `atten_lim_db` caps how much noise is taken out
/// (100 for no cap). Null when the model can't be loaded.
#[no_mangle]
pub extern "C" fn df_new(atten_lim_db: f32) -> *mut Denoiser {
    let params = RuntimeParams::default_with_ch(1)
        .with_atten_lim(atten_lim_db)
        .with_thresholds(MIN_DB_THRESH, MAX_DB_ERB_THRESH, MAX_DB_DF_THRESH);
    match DfTract::new(DfParams::default(), &params) {
        Ok(model) => {
            let hop = model.hop_size;
            Box::into_raw(Box::new(Denoiser {
                model,
                input: vec![0.0; hop],
                output: vec![0.0; hop],
            }))
        }
        Err(_) => std::ptr::null_mut(),
    }
}

/// Samples per frame (the model's hop size: 480 at 48 kHz).
///
/// # Safety
/// `st` is a live pointer from `df_new`.
#[no_mangle]
pub unsafe extern "C" fn df_frame_length(st: *const Denoiser) -> usize {
    (*st).input.len()
}

/// Where the worker writes the next frame (normalised -1..1 samples).
///
/// # Safety
/// `st` is a live pointer from `df_new`.
#[no_mangle]
pub unsafe extern "C" fn df_input(st: *mut Denoiser) -> *mut f32 {
    (*st).input.as_mut_ptr()
}

/// Where `df_process` leaves the denoised frame.
///
/// # Safety
/// `st` is a live pointer from `df_new`.
#[no_mangle]
pub unsafe extern "C" fn df_output(st: *mut Denoiser) -> *const f32 {
    (*st).output.as_ptr()
}

/// Denoises the input buffer into the output buffer. Returns the frame's
/// local SNR in dB, or NaN when processing failed (the output is then
/// silence).
///
/// # Safety
/// `st` is a live pointer from `df_new`.
#[no_mangle]
pub unsafe extern "C" fn df_process(st: *mut Denoiser) -> f32 {
    let state = &mut *st;
    let hop = state.input.len();
    let (Ok(noisy), Ok(enhanced)) = (
        ArrayView2::from_shape((1, hop), state.input.as_slice()),
        ArrayViewMut2::from_shape((1, hop), state.output.as_mut_slice()),
    ) else {
        return f32::NAN;
    };
    match state.model.process(noisy, enhanced) {
        Ok(lsnr) => lsnr,
        Err(_) => {
            state.output.fill(0.0);
            f32::NAN
        }
    }
}

/// Changes how much noise is taken out, in dB (100 for no cap).
///
/// # Safety
/// `st` is a live pointer from `df_new`.
#[no_mangle]
pub unsafe extern "C" fn df_set_atten_lim(st: *mut Denoiser, atten_lim_db: f32) {
    (*st).model.set_atten_lim(atten_lim_db);
}

/// Frees a denoiser.
///
/// # Safety
/// `st` came from `df_new` and is not used afterwards.
#[no_mangle]
pub unsafe extern "C" fn df_free(st: *mut Denoiser) {
    if !st.is_null() {
        drop(Box::from_raw(st));
    }
}

// ── Randomness ──────────────────────────────────────────────────────────────
//
// wasm32-unknown-unknown has no entropy source, and nothing here needs one:
// the only caller is tract's random-number ops, which DeepFilterNet never
// runs. getrandom gets a non-cryptographic generator (splitmix64) instead of
// Web Crypto, so the module needs no imports.

static mut RNG_STATE: u64 = 0x9E37_79B9_7F4A_7C15;

fn fill_pseudo_random(dest: &mut [u8]) {
    for chunk in dest.chunks_mut(8) {
        // SAFETY: the module is single-threaded (one worker, no shared memory).
        let z = unsafe {
            RNG_STATE = RNG_STATE.wrapping_add(0x9E37_79B9_7F4A_7C15);
            RNG_STATE
        };
        let mut z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        chunk.copy_from_slice(&z.to_le_bytes()[..chunk.len()]);
    }
}

fn pseudo_getrandom(dest: &mut [u8]) -> Result<(), getrandom::Error> {
    fill_pseudo_random(dest);
    Ok(())
}
getrandom::register_custom_getrandom!(pseudo_getrandom);

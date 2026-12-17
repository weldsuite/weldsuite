//! One run of the guest under wasmtime: compiled once per process, a fresh
//! instance per run, with a fuel budget (CPU), a memory cap, and the nine
//! WASI preview 1 functions it imports implemented here, in memory:
//!
//! - stdin is the request and stdout the answer (capped); stderr is kept
//!   for the log (a panic's message);
//! - no arguments, no environment, no files, no sockets;
//! - the clock and the random numbers are the run's own, fixed values, the
//!   same in every replay of one `run_code` (see the guest's docs);
//! - `poll_oneoff` is not supported (nothing in the guest sleeps).
//!
//! Anything else the module might import is a trap.

use std::sync::OnceLock;

use wasmtime::{
    Caller, Config, Engine, Extern, InstancePre, Linker, Module, OptLevel, ResourceLimiter, Store,
    Trap,
};

/// The guest, built by `build.rs`.
static GUEST: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/codemode-guest.wasm"));

const WASI: &str = "wasi_snapshot_preview1";

/// WASI preview 1 error numbers.
const SUCCESS: i32 = 0;
const BADF: i32 = 8;
const FAULT: i32 = 21;
const INVAL: i32 = 28;
const NOSYS: i32 = 52;

/// The most of stderr kept.
const MAX_STDERR_BYTES: usize = 4 * 1024;

/// What one run may use.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Budget {
    /// Fuel: about one per WebAssembly instruction.
    pub(crate) fuel: u64,
    /// The guest's linear memory, in bytes.
    pub(crate) memory_bytes: usize,
    /// The most stdout kept, in bytes.
    pub(crate) output_bytes: usize,
    /// What the clock says, in nanoseconds since the epoch.
    pub(crate) clock_ns: u64,
    /// The random numbers' seed.
    pub(crate) seed: u64,
}

/// Why a run produced no answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Failure {
    /// The fuel ran out: the code computed for too long.
    OutOfFuel,
    /// The code wanted more memory than the cap.
    OutOfMemory,
    /// The answer outgrew the output cap.
    OutputTooLarge,
    /// The guest crashed or couldn't start.
    Crashed(String),
}

/// A finished run: stdout, the fuel it used, and whether the code was
/// refused memory along the way (Boa throws a `RangeError` then).
#[derive(Debug)]
pub(crate) struct Finished {
    pub(crate) stdout: Vec<u8>,
    pub(crate) fuel_used: u64,
    pub(crate) memory_denied: bool,
}

struct Compiled {
    engine: Engine,
    pre: InstancePre<Guest>,
}

static COMPILED: OnceLock<Result<Compiled, String>> = OnceLock::new();

/// Compile the guest, once per process (a few seconds). Every run calls it;
/// call it ahead to take that off the first run.
pub(crate) fn prepare() -> Result<(), String> {
    compiled().map(|_| ())
}

/// Whether the guest has been compiled, or has failed to.
pub(crate) fn is_compiled() -> bool {
    COMPILED.get().is_some()
}

fn compiled() -> Result<&'static Compiled, String> {
    COMPILED.get_or_init(compile).as_ref().map_err(Clone::clone)
}

fn compile() -> Result<Compiled, String> {
    let mut config = Config::new();
    config.consume_fuel(true);
    config.cranelift_opt_level(OptLevel::Speed);
    let engine = Engine::new(&config).map_err(|error| format!("wasmtime: {error}"))?;
    let module = Module::new(&engine, GUEST).map_err(|error| format!("the guest: {error}"))?;
    let mut linker: Linker<Guest> = Linker::new(&engine);
    define_wasi(&mut linker).map_err(|error| format!("WASI: {error}"))?;
    linker
        .define_unknown_imports_as_traps(&module)
        .map_err(|error| format!("imports: {error}"))?;
    let pre = linker
        .instantiate_pre(&module)
        .map_err(|error| format!("the guest's imports: {error}"))?;
    Ok(Compiled { engine, pre })
}

/// The instance's host state.
struct Guest {
    stdin: Vec<u8>,
    read: usize,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    output_bytes: usize,
    output_overflowed: bool,
    clock_ns: u64,
    random: SplitMix64,
    memory_bytes: usize,
    memory_denied: bool,
    exit_code: Option<i32>,
}

impl ResourceLimiter for Guest {
    fn memory_growing(
        &mut self,
        _current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        if desired > self.memory_bytes {
            self.memory_denied = true;
            return Ok(false);
        }
        Ok(true)
    }

    fn table_growing(
        &mut self,
        _current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        Ok(desired <= 100_000)
    }

    fn instances(&self) -> usize {
        1
    }

    fn memories(&self) -> usize {
        1
    }

    fn tables(&self) -> usize {
        4
    }
}

/// `proc_exit`, carried out of the guest as an error.
#[derive(Debug)]
struct Exit(i32);

impl std::fmt::Display for Exit {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "exit {}", self.0)
    }
}

impl std::error::Error for Exit {}

/// Run the guest once with `stdin`.
pub(crate) fn execute(stdin: Vec<u8>, budget: &Budget) -> Result<Finished, Failure> {
    let compiled = compiled().map_err(Failure::Crashed)?;
    let mut store = Store::new(
        &compiled.engine,
        Guest {
            stdin,
            read: 0,
            stdout: Vec::new(),
            stderr: Vec::new(),
            output_bytes: budget.output_bytes,
            output_overflowed: false,
            clock_ns: budget.clock_ns,
            random: SplitMix64(budget.seed),
            memory_bytes: budget.memory_bytes,
            memory_denied: false,
            exit_code: None,
        },
    );
    store.limiter(|guest| guest);
    store
        .set_fuel(budget.fuel)
        .map_err(|error| Failure::Crashed(error.to_string()))?;
    let outcome = compiled
        .pre
        .instantiate(&mut store)
        .and_then(|instance| instance.get_typed_func::<(), ()>(&mut store, "_start"))
        .and_then(|start| start.call(&mut store, ()));
    let fuel_used = budget.fuel - store.get_fuel().unwrap_or(0);
    let guest = store.into_data();
    if let Err(error) = outcome
        && guest.exit_code.is_none()
    {
        if guest.output_overflowed {
            return Err(Failure::OutputTooLarge);
        }
        if guest.memory_denied {
            return Err(Failure::OutOfMemory);
        }
        if let Some(Trap::OutOfFuel) = error.downcast_ref::<Trap>() {
            return Err(Failure::OutOfFuel);
        }
        let stderr = String::from_utf8_lossy(&guest.stderr);
        tracing::warn!(%error, stderr = %stderr, "codemode: the guest trapped");
        return Err(Failure::Crashed(error.to_string()));
    }
    if guest.output_overflowed {
        return Err(Failure::OutputTooLarge);
    }
    if guest.exit_code.is_some_and(|code| code != 0) {
        let stderr = String::from_utf8_lossy(&guest.stderr);
        tracing::warn!(stderr = %stderr, "codemode: the guest exited with an error");
        return Err(Failure::Crashed(format!(
            "the sandbox exited with code {}",
            guest.exit_code.unwrap_or_default()
        )));
    }
    Ok(Finished {
        stdout: guest.stdout,
        fuel_used,
        memory_denied: guest.memory_denied,
    })
}

/// The random numbers: splitmix64, seeded per `run_code`. Not secret; the
/// same seed gives the same numbers in every replay.
struct SplitMix64(u64);

impl SplitMix64 {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
}

/// The guest's exported memory.
fn memory(caller: &mut Caller<'_, Guest>) -> Option<wasmtime::Memory> {
    caller.get_export("memory").and_then(Extern::into_memory)
}

fn read_bytes(caller: &mut Caller<'_, Guest>, at: i32, len: usize) -> Option<Vec<u8>> {
    let memory = memory(caller)?;
    let mut buffer = vec![0; len];
    memory
        .read(&*caller, usize::try_from(at).ok()?, &mut buffer)
        .ok()?;
    Some(buffer)
}

fn write_bytes(caller: &mut Caller<'_, Guest>, at: i32, bytes: &[u8]) -> bool {
    let (Some(memory), Ok(at)) = (memory(caller), usize::try_from(at)) else {
        return false;
    };
    memory.write(&mut *caller, at, bytes).is_ok()
}

fn write_u32(caller: &mut Caller<'_, Guest>, at: i32, value: u32) -> bool {
    write_bytes(caller, at, &value.to_le_bytes())
}

fn write_u64(caller: &mut Caller<'_, Guest>, at: i32, value: u64) -> bool {
    write_bytes(caller, at, &value.to_le_bytes())
}

/// The `(buffer, length)` pairs of an iovec array.
fn iovecs(caller: &mut Caller<'_, Guest>, at: i32, count: i32) -> Option<Vec<(i32, usize)>> {
    let count = usize::try_from(count).ok()?;
    let raw = read_bytes(caller, at, count.checked_mul(8)?)?;
    raw.as_chunks::<8>()
        .0
        .iter()
        .map(|pair| {
            let buffer = u32::from_le_bytes([pair[0], pair[1], pair[2], pair[3]]);
            let length = u32::from_le_bytes([pair[4], pair[5], pair[6], pair[7]]);
            Some((i32::try_from(buffer).ok()?, usize::try_from(length).ok()?))
        })
        .collect()
}

fn errno(ok: bool) -> i32 {
    if ok { SUCCESS } else { FAULT }
}

#[allow(clippy::too_many_lines, reason = "one closure per WASI function")]
fn define_wasi(linker: &mut Linker<Guest>) -> wasmtime::Result<()> {
    linker.func_wrap(
        WASI,
        "fd_write",
        |mut caller: Caller<'_, Guest>, fd: i32, iovs: i32, count: i32, written: i32| -> i32 {
            if fd != 1 && fd != 2 {
                return BADF;
            }
            let Some(pieces) = iovecs(&mut caller, iovs, count) else {
                return FAULT;
            };
            let mut total: usize = 0;
            for (at, length) in pieces {
                let Some(bytes) = read_bytes(&mut caller, at, length) else {
                    return FAULT;
                };
                total += bytes.len();
                let guest = caller.data_mut();
                if fd == 1 {
                    if guest.stdout.len() + bytes.len() > guest.output_bytes {
                        guest.output_overflowed = true;
                        return FAULT;
                    }
                    guest.stdout.extend_from_slice(&bytes);
                } else {
                    let room = MAX_STDERR_BYTES.saturating_sub(guest.stderr.len());
                    guest
                        .stderr
                        .extend_from_slice(&bytes[..bytes.len().min(room)]);
                }
            }
            let Ok(total) = u32::try_from(total) else {
                return INVAL;
            };
            errno(write_u32(&mut caller, written, total))
        },
    )?;
    linker.func_wrap(
        WASI,
        "fd_read",
        |mut caller: Caller<'_, Guest>, fd: i32, iovs: i32, count: i32, read: i32| -> i32 {
            if fd != 0 {
                return BADF;
            }
            let Some(pieces) = iovecs(&mut caller, iovs, count) else {
                return FAULT;
            };
            let mut total: usize = 0;
            for (at, length) in pieces {
                let guest = caller.data();
                let start = guest.read;
                let end = (start + length).min(guest.stdin.len());
                let chunk = guest.stdin[start..end].to_vec();
                if !write_bytes(&mut caller, at, &chunk) {
                    return FAULT;
                }
                caller.data_mut().read = end;
                total += chunk.len();
                if chunk.len() < length {
                    break;
                }
            }
            let Ok(total) = u32::try_from(total) else {
                return INVAL;
            };
            errno(write_u32(&mut caller, read, total))
        },
    )?;
    linker.func_wrap(
        WASI,
        "random_get",
        |mut caller: Caller<'_, Guest>, at: i32, length: i32| -> i32 {
            let Ok(length) = usize::try_from(length) else {
                return INVAL;
            };
            let mut bytes = Vec::with_capacity(length + 8);
            while bytes.len() < length {
                let next = caller.data_mut().random.next();
                bytes.extend_from_slice(&next.to_le_bytes());
            }
            bytes.truncate(length);
            errno(write_bytes(&mut caller, at, &bytes))
        },
    )?;
    linker.func_wrap(
        WASI,
        "clock_time_get",
        |mut caller: Caller<'_, Guest>, clock: i32, _precision: i64, at: i32| -> i32 {
            // 0 is the realtime clock; the monotonic and CPU clocks count
            // from the start of the run and never move.
            let now = if clock == 0 {
                caller.data().clock_ns
            } else {
                0
            };
            errno(write_u64(&mut caller, at, now))
        },
    )?;
    linker.func_wrap(
        WASI,
        "environ_sizes_get",
        |mut caller: Caller<'_, Guest>, count: i32, size: i32| -> i32 {
            errno(write_u32(&mut caller, count, 0) && write_u32(&mut caller, size, 0))
        },
    )?;
    linker.func_wrap(
        WASI,
        "environ_get",
        |_caller: Caller<'_, Guest>, _environ: i32, _buffer: i32| -> i32 { SUCCESS },
    )?;
    linker.func_wrap(
        WASI,
        "poll_oneoff",
        |_caller: Caller<'_, Guest>, _in: i32, _out: i32, _count: i32, _events: i32| -> i32 {
            NOSYS
        },
    )?;
    linker.func_wrap(WASI, "sched_yield", |_caller: Caller<'_, Guest>| -> i32 {
        SUCCESS
    })?;
    linker.func_wrap(
        WASI,
        "proc_exit",
        |mut caller: Caller<'_, Guest>, code: i32| -> wasmtime::Result<()> {
            caller.data_mut().exit_code = Some(code);
            Err(wasmtime::Error::new(Exit(code)))
        },
    )?;
    Ok(())
}

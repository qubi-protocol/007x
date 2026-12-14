//! Tiny synchronous ABI with one scratch buffer per module instance.
//! All memory belongs to Rust. JS copies bytes between reserve and run, then
//! reads the contiguous result before the next reserve. There are no imports.
use std::cell::RefCell;

use crate::{evaluate_json, MAX_BYTES};

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_BYTES {
        return std::ptr::null_mut();
    }
    BUFFER.with_borrow_mut(|bytes| {
        bytes.resize(len, 0);
        bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn run() -> *const u8 {
    BUFFER.with_borrow_mut(|bytes| {
        let result = evaluate_json(bytes);
        bytes.clear();
        let encoded = match result {
            Ok(decision) => serde_json::to_writer(&mut *bytes, &decision),
            Err(message) => serde_json::to_writer(&mut *bytes, message),
        };
        if encoded.is_err() {
            return std::ptr::null();
        }
        bytes.as_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize {
    BUFFER.with_borrow(Vec::len)
}

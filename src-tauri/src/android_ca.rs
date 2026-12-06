//! The device's CA store on Android, for the shell's HTTP clients (`net::tls_roots`).
//!
//! `KeyStore.getInstance("AndroidCAStore")` lists the system CAs the user hasn't disabled and the
//! CAs the user added, the same anchors the WebView trusts through
//! `network_security_config.xml` (`<certificates src="system"/>` + `src="user"`). Read over JNI
//! with the process's JavaVM, which tao stores in `ndk_context` when the activity starts.
//! Nothing here is restrictive: any failure means "no device certificates" and the caller keeps
//! the bundled webpki roots.

use jni::objects::{JByteArray, JObject, JString, JValue};
use jni::JNIEnv;

/// More than any real device holds; a bound so a broken store can't grow without end.
const MAX_DEVICE_CAS: usize = 2000;

/// DER bytes of every certificate in the device's CA store. Errors are plain text (no secrets).
pub(crate) fn device_certificates() -> Result<Vec<Vec<u8>>, String> {
    // `android_context()` panics when nothing set it up; that is never fatal here.
    let ctx = std::panic::catch_unwind(ndk_context::android_context)
        .map_err(|_| "no Android context".to_string())?;
    if ctx.vm().is_null() {
        return Err("no JavaVM".into());
    }
    // SAFETY: tao hands ndk_context the process's JavaVM pointer at startup; the VM lives as
    // long as the process.
    let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }.map_err(|e| e.to_string())?;
    // A no-op on an already attached thread; a worker thread is detached again on drop.
    let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;
    let read = env.with_local_frame(16, read_store);
    read.map_err(|e| {
        let _ = env.exception_clear();
        e.to_string()
    })
}

fn read_store(env: &mut JNIEnv) -> jni::errors::Result<Vec<Vec<u8>>> {
    let name = env.new_string("AndroidCAStore")?;
    let store = env
        .call_static_method(
            "java/security/KeyStore",
            "getInstance",
            "(Ljava/lang/String;)Ljava/security/KeyStore;",
            &[JValue::Object(&name)],
        )?
        .l()?;
    env.call_method(
        &store,
        "load",
        "(Ljava/security/KeyStore$LoadStoreParameter;)V",
        &[JValue::Object(&JObject::null())],
    )?;
    let aliases = env
        .call_method(&store, "aliases", "()Ljava/util/Enumeration;", &[])?
        .l()?;
    let mut out = Vec::new();
    // Bounded by entries seen, not certificates read, so a store that keeps throwing ends too.
    for _ in 0..MAX_DEVICE_CAS {
        if !env
            .call_method(&aliases, "hasMoreElements", "()Z", &[])?
            .z()?
        {
            break;
        }
        // One frame per certificate keeps the local reference table small.
        let one = env.with_local_frame(8, |env| -> jni::errors::Result<Option<Vec<u8>>> {
            let alias = env
                .call_method(&aliases, "nextElement", "()Ljava/lang/Object;", &[])?
                .l()?;
            let alias = JString::from(alias);
            let cert = env
                .call_method(
                    &store,
                    "getCertificate",
                    "(Ljava/lang/String;)Ljava/security/cert/Certificate;",
                    &[JValue::Object(&alias)],
                )?
                .l()?;
            if cert.is_null() {
                return Ok(None);
            }
            let der = JByteArray::from(env.call_method(&cert, "getEncoded", "()[B", &[])?.l()?);
            Ok(Some(env.convert_byte_array(&der)?))
        });
        match one {
            Ok(der) => out.extend(der),
            // One unreadable entry: skip it, keep the rest.
            Err(jni::errors::Error::JavaException) => env.exception_clear()?,
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

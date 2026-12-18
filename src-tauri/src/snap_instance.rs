//! Single-instance activation inside a strictly confined snap.
//!
//! tauri-plugin-single-instance owns a D-Bus name, which a snap may only do
//! through a `dbus` slot, and the Snap Store holds every such slot for manual
//! review. Inside a snap we therefore use a Unix socket in the snap's private
//! runtime directory instead: the first instance listens, later launches send
//! their arguments to it and exit.

use std::io::{self, BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};

/// What a launch should do after trying to reach an earlier instance.
pub enum Launch {
    /// No other instance answered: keep running and accept later launches.
    Primary(UnixListener),
    /// The arguments were handed to the running instance: exit now.
    Forwarded,
}

/// The socket path, when running inside a snap.
pub fn socket_path() -> Option<PathBuf> {
    std::env::var_os("SNAP")?;
    let dir = std::env::var_os("XDG_RUNTIME_DIR").or_else(|| std::env::var_os("SNAP_USER_DATA"))?;
    Some(PathBuf::from(dir).join("daymark.sock"))
}

/// Forwards `args` to a running instance, or becomes the primary instance.
pub fn acquire(path: &Path, args: &[String]) -> io::Result<Launch> {
    if let Ok(mut stream) = UnixStream::connect(path) {
        for argument in args {
            writeln!(stream, "{}", argument.replace('\n', " "))?;
        }
        return Ok(Launch::Forwarded);
    }
    // Nothing answered, so any file left at the path is from a crashed run.
    match std::fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    Ok(Launch::Primary(UnixListener::bind(path)?))
}

/// Calls `on_launch` with the arguments of every later launch, on its own thread.
pub fn serve(listener: UnixListener, on_launch: impl Fn(Vec<String>) + Send + 'static) {
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let args = BufReader::new(stream)
                .lines()
                .map_while(Result::ok)
                .collect();
            on_launch(args);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    fn temp_socket(name: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("daymark-test-{}-{name}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        path
    }

    #[test]
    fn second_launch_forwards_its_arguments_to_the_first() {
        let path = temp_socket("forward");
        let Launch::Primary(listener) = acquire(&path, &[]).unwrap() else {
            panic!("the first launch must become primary");
        };
        let (sender, receiver) = mpsc::channel();
        serve(listener, move |args| sender.send(args).unwrap());

        let args = vec!["dev-notes".to_string(), "--toggle".to_string()];
        assert!(matches!(acquire(&path, &args).unwrap(), Launch::Forwarded));
        assert_eq!(receiver.recv_timeout(Duration::from_secs(5)).unwrap(), args);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn stale_socket_from_a_crashed_run_is_replaced() {
        let path = temp_socket("stale");
        drop(UnixListener::bind(&path).unwrap()); // leaves the file, nobody listening
        assert!(matches!(acquire(&path, &[]).unwrap(), Launch::Primary(_)));
        let _ = std::fs::remove_file(&path);
    }
}

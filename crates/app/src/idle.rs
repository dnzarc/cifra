use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub(crate) struct Session<T> {
    pub value: Option<T>,
    last: Instant,
    timeout: Duration,
}

impl<T> Session<T> {
    fn empty() -> Self {
        Self {
            value: None,
            last: Instant::now(),
            timeout: Duration::from_secs(300),
        }
    }

    pub fn expire(&mut self) {
        if self.last.elapsed() >= self.timeout {
            self.value = None;
        }
    }

    pub fn begin(&mut self, value: T) {
        self.last = Instant::now();
        self.value = Some(value);
    }

    pub fn activity(&mut self, minutes: u64) -> bool {
        self.expire();
        if self.value.is_none() {
            return false;
        }
        self.timeout = Duration::from_secs(match minutes {
            1 => 60,
            15 => 900,
            _ => 300,
        });
        self.last = Instant::now();
        true
    }
}

pub(crate) struct IdleVault<T>(Arc<Mutex<Session<T>>>);

impl<T: Send + 'static> IdleVault<T> {
    pub fn new() -> Self {
        let inner = Arc::new(Mutex::new(Session::<T>::empty()));
        let weak = Arc::downgrade(&inner);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(1));
            let Some(state) = weak.upgrade() else {
                break;
            };
            if let Ok(mut guard) = state.lock() {
                guard.expire();
            };
        });
        Self(inner)
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Session<T>>, String> {
        let mut guard = self.0.lock().map_err(|_| super::busy())?;
        guard.expire();
        Ok(guard)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expired_sessions_cannot_be_revived_by_input() {
        let mut s = Session::empty();
        s.begin(1);
        assert!(s.activity(1));
        s.last -= Duration::from_secs(61);
        assert!(!s.activity(15));
        assert!(s.value.is_none());
        s.begin(2);
        assert!(s.activity(0));
        assert_eq!(s.timeout, Duration::from_secs(300));
        s.last -= Duration::from_secs(240);
        assert!(s.activity(15));
        s.last -= Duration::from_secs(301);
        s.expire();
        assert_eq!(s.value, Some(2));
    }
}

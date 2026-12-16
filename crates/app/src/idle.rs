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

    pub fn clear(&mut self) {
        self.value = None;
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
        #[cfg(windows)]
        {
            let weak_lock = Arc::downgrade(&inner);
            windows_session_lock::spawn(move || {
                let Some(state) = weak_lock.upgrade() else {
                    return false;
                };
                if let Ok(mut guard) = state.lock() {
                    guard.clear();
                }
                true
            });
        }
        Self(inner)
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Session<T>>, String> {
        let mut guard = self.0.lock().map_err(|_| super::busy())?;
        guard.expire();
        Ok(guard)
    }
}

#[cfg(windows)]
mod windows_session_lock {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    type HWND = *mut c_void;
    type HINSTANCE = *mut c_void;
    type HMENU = *mut c_void;
    type HICON = *mut c_void;
    type HCURSOR = *mut c_void;
    type HBRUSH = *mut c_void;
    type LPVOID = *mut c_void;
    type WPARAM = usize;
    type LPARAM = isize;
    type LRESULT = isize;
    type UINT = u32;
    type DWORD = u32;
    type BOOL = i32;
    type ATOM = u16;
    type LPCWSTR = *const u16;
    type WNDPROC = unsafe extern "system" fn(HWND, UINT, WPARAM, LPARAM) -> LRESULT;

    const WM_WTSSESSION_CHANGE: UINT = 0x02B1;
    const WTS_SESSION_LOCK: WPARAM = 0x7;
    const NOTIFY_FOR_THIS_SESSION: DWORD = 0;
    const HWND_MESSAGE: HWND = (-3isize) as HWND;

    #[repr(C)]
    struct WNDCLASSEXW {
        cb_size: UINT,
        style: UINT,
        lpfn_wnd_proc: Option<WNDPROC>,
        cb_cls_extra: i32,
        cb_wnd_extra: i32,
        h_instance: HINSTANCE,
        h_icon: HICON,
        h_cursor: HCURSOR,
        hbr_background: HBRUSH,
        lpsz_menu_name: LPCWSTR,
        lpsz_class_name: LPCWSTR,
        h_icon_sm: HICON,
    }

    #[repr(C)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    struct MSG {
        hwnd: HWND,
        message: UINT,
        w_param: WPARAM,
        l_param: LPARAM,
        time: DWORD,
        pt: POINT,
    }

    #[link(name = "user32")]
    extern "system" {
        fn RegisterClassExW(lpwcx: *const WNDCLASSEXW) -> ATOM;
        fn CreateWindowExW(
            dw_ex_style: DWORD,
            lp_class_name: LPCWSTR,
            lp_window_name: LPCWSTR,
            dw_style: DWORD,
            x: i32,
            y: i32,
            n_width: i32,
            n_height: i32,
            h_wnd_parent: HWND,
            h_menu: HMENU,
            h_instance: HINSTANCE,
            lp_param: LPVOID,
        ) -> HWND;
        fn DestroyWindow(h_wnd: HWND) -> BOOL;
        fn DefWindowProcW(h_wnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
        fn GetMessageW(
            lp_msg: *mut MSG,
            h_wnd: HWND,
            w_msg_filter_min: UINT,
            w_msg_filter_max: UINT,
        ) -> BOOL;
        fn TranslateMessage(lp_msg: *const MSG) -> BOOL;
        fn DispatchMessageW(lp_msg: *const MSG) -> LRESULT;
        fn PostQuitMessage(n_exit_code: i32);
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: LPCWSTR) -> HINSTANCE;
    }

    #[link(name = "wtsapi32")]
    extern "system" {
        fn WTSRegisterSessionNotification(h_wnd: HWND, dw_flags: DWORD) -> BOOL;
        fn WTSUnRegisterSessionNotification(h_wnd: HWND) -> BOOL;
    }

    thread_local! {
        static ON_LOCK: RefCell<Option<Box<dyn Fn() -> bool>>> = const { RefCell::new(None) };
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: UINT,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if msg == WM_WTSSESSION_CHANGE && w_param == WTS_SESSION_LOCK {
            let keep_alive = ON_LOCK.with(|cell| {
                cell.borrow().as_ref().map(|cb| cb()).unwrap_or(false)
            });
            if !keep_alive {
                PostQuitMessage(0);
            }
        }
        DefWindowProcW(hwnd, msg, w_param, l_param)
    }

    pub fn spawn(on_lock: impl Fn() -> bool + Send + 'static) {
        std::thread::spawn(move || {
            ON_LOCK.with(|cell| {
                *cell.borrow_mut() = Some(Box::new(on_lock));
            });

            let class_name: Vec<u16> = "CifraSessionLockWatcher\0".encode_utf16().collect();
            unsafe {
                let h_instance = GetModuleHandleW(null());
                let wc = WNDCLASSEXW {
                    cb_size: std::mem::size_of::<WNDCLASSEXW>() as UINT,
                    style: 0,
                    lpfn_wnd_proc: Some(wnd_proc),
                    cb_cls_extra: 0,
                    cb_wnd_extra: 0,
                    h_instance,
                    h_icon: null_mut(),
                    h_cursor: null_mut(),
                    hbr_background: null_mut(),
                    lpsz_menu_name: null(),
                    lpsz_class_name: class_name.as_ptr(),
                    h_icon_sm: null_mut(),
                };
                let _ = RegisterClassExW(&wc);
                let hwnd = CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    class_name.as_ptr(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    null_mut(),
                    h_instance,
                    null_mut(),
                );
                if hwnd.is_null() {
                    ON_LOCK.with(|cell| {
                        *cell.borrow_mut() = None;
                    });
                    return;
                }
                let registered = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) != 0;
                if registered {
                    let mut msg = std::mem::zeroed::<MSG>();
                    while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    WTSUnRegisterSessionNotification(hwnd);
                }
                DestroyWindow(hwnd);
            }

            ON_LOCK.with(|cell| {
                *cell.borrow_mut() = None;
            });
        });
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

    #[test]
    fn clear_drops_session_immediately() {
        let mut s = Session::empty();
        s.begin(42);
        assert_eq!(s.value, Some(42));
        s.clear();
        assert!(s.value.is_none());
        assert!(!s.activity(15));
    }
}

#![cfg(windows)]

use std::cell::RefCell;
use std::ffi::c_void;
use std::ptr::{null, null_mut};

use tauri::{AppHandle, Emitter, Manager};

use crate::AppState;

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

const WM_NULL: UINT = 0x0000;
const WM_DESTROY: UINT = 0x0002;
const WM_APP: UINT = 0x8000;
const WM_TRAYICON: UINT = WM_APP + 1;
const WM_HOTKEY: UINT = 0x0312;
const WM_LBUTTONDBLCLK: UINT = 0x0203;
const WM_RBUTTONUP: UINT = 0x0205;
const WM_CONTEXTMENU: UINT = 0x007B;

const NIM_ADD: DWORD = 0x0000_0000;
const NIM_DELETE: DWORD = 0x0000_0002;
const NIF_MESSAGE: UINT = 0x0000_0001;
const NIF_ICON: UINT = 0x0000_0002;
const NIF_TIP: UINT = 0x0000_0004;

const MF_STRING: UINT = 0x0000_0000;
const MF_SEPARATOR: UINT = 0x0000_0800;
const TPM_NONOTIFY: UINT = 0x0080;
const TPM_RETURNCMD: UINT = 0x0100;
const TPM_RIGHTBUTTON: UINT = 0x0002;

const MOD_ALT: UINT = 0x0001;
const MOD_CONTROL: UINT = 0x0002;
const MOD_NOREPEAT: UINT = 0x4000;
const VK_C: UINT = 0x43;

const IDI_APPLICATION: LPCWSTR = 32512usize as LPCWSTR;
const HWND_MESSAGE: HWND = (-3isize) as HWND;

const TRAY_ICON_ID: UINT = 1;
const HOTKEY_ID: i32 = 1;
const IDM_TOGGLE: usize = 1001;
const IDM_LOCK: usize = 1002;
const IDM_QUIT: usize = 1003;

#[repr(C)]
struct GUID {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[repr(C)]
struct NOTIFYICONDATAW {
    cb_size: DWORD,
    h_wnd: HWND,
    u_id: UINT,
    u_flags: UINT,
    u_callback_message: UINT,
    h_icon: HICON,
    sz_tip: [u16; 128],
    dw_state: DWORD,
    dw_state_mask: DWORD,
    sz_info: [u16; 256],
    u_timeout_or_version: UINT,
    sz_info_title: [u16; 64],
    dw_info_flags: DWORD,
    guid_item: GUID,
    h_balloon_icon: HICON,
}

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
    fn PostMessageW(h_wnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> BOOL;
    fn PostQuitMessage(n_exit_code: i32);
    fn LoadIconW(h_instance: HINSTANCE, lp_icon_name: LPCWSTR) -> HICON;
    fn CreatePopupMenu() -> HMENU;
    fn AppendMenuW(
        h_menu: HMENU,
        u_flags: UINT,
        u_id_new_item: usize,
        lp_new_item: LPCWSTR,
    ) -> BOOL;
    fn TrackPopupMenu(
        h_menu: HMENU,
        u_flags: UINT,
        x: i32,
        y: i32,
        n_reserved: i32,
        h_wnd: HWND,
        prc_rect: *const c_void,
    ) -> BOOL;
    fn DestroyMenu(h_menu: HMENU) -> BOOL;
    fn GetCursorPos(lp_point: *mut POINT) -> BOOL;
    fn SetForegroundWindow(h_wnd: HWND) -> BOOL;
    fn RegisterHotKey(h_wnd: HWND, id: i32, fs_modifiers: UINT, vk: UINT) -> BOOL;
    fn UnregisterHotKey(h_wnd: HWND, id: i32) -> BOOL;
}

#[link(name = "shell32")]
extern "system" {
    fn Shell_NotifyIconW(dw_message: DWORD, lp_data: *const NOTIFYICONDATAW) -> BOOL;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(lp_module_name: LPCWSTR) -> HINSTANCE;
}

thread_local! {
    static APP_HANDLE: RefCell<Option<AppHandle>> = const { RefCell::new(None) };
}

fn wide_null(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = window.hide();
        } else {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
}

fn lock_vault(app: &AppHandle) {
    if let Ok(mut guard) = app.state::<AppState>().unlocked.lock() {
        guard.clear();
    }
    let _ = app.emit("cifra://lock", ());
}

fn make_notify_icon_data(hwnd: HWND, icon: HICON) -> NOTIFYICONDATAW {
    let mut tip = [0u16; 128];
    let tip_text = wide_null("Cifra");
    let copy_len = tip_text.len().min(tip.len());
    tip[..copy_len].copy_from_slice(&tip_text[..copy_len]);

    NOTIFYICONDATAW {
        cb_size: std::mem::size_of::<NOTIFYICONDATAW>() as DWORD,
        h_wnd: hwnd,
        u_id: TRAY_ICON_ID,
        u_flags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
        u_callback_message: WM_TRAYICON,
        h_icon: icon,
        sz_tip: tip,
        dw_state: 0,
        dw_state_mask: 0,
        sz_info: [0; 256],
        u_timeout_or_version: 0,
        sz_info_title: [0; 64],
        dw_info_flags: 0,
        guid_item: GUID {
            data1: 0,
            data2: 0,
            data3: 0,
            data4: [0; 8],
        },
        h_balloon_icon: null_mut(),
    }
}

unsafe fn show_context_menu(hwnd: HWND) {
    let menu = CreatePopupMenu();
    if menu.is_null() {
        return;
    }
    let label_toggle = wide_null("Show / Hide");
    let label_lock = wide_null("Lock vault");
    let label_quit = wide_null("Quit");
    AppendMenuW(menu, MF_STRING, IDM_TOGGLE, label_toggle.as_ptr());
    AppendMenuW(menu, MF_STRING, IDM_LOCK, label_lock.as_ptr());
    AppendMenuW(menu, MF_SEPARATOR, 0, null());
    AppendMenuW(menu, MF_STRING, IDM_QUIT, label_quit.as_ptr());

    let mut pt = POINT { x: 0, y: 0 };
    GetCursorPos(&mut pt);
    SetForegroundWindow(hwnd);
    let cmd = TrackPopupMenu(
        menu,
        TPM_RIGHTBUTTON | TPM_NONOTIFY | TPM_RETURNCMD,
        pt.x,
        pt.y,
        0,
        hwnd,
        null(),
    ) as usize;
    DestroyMenu(menu);
    PostMessageW(hwnd, WM_NULL, 0, 0);

    match cmd {
        IDM_TOGGLE => APP_HANDLE.with(|cell| {
            if let Some(app) = cell.borrow().as_ref() {
                toggle_main_window(app);
            }
        }),
        IDM_LOCK => APP_HANDLE.with(|cell| {
            if let Some(app) = cell.borrow().as_ref() {
                lock_vault(app);
            }
        }),
        IDM_QUIT => {
            let nid = make_notify_icon_data(hwnd, null_mut());
            Shell_NotifyIconW(NIM_DELETE, &nid);
            UnregisterHotKey(hwnd, HOTKEY_ID);
            DestroyWindow(hwnd);
            APP_HANDLE.with(|cell| {
                if let Some(app) = cell.borrow().as_ref() {
                    app.exit(0);
                }
            });
        }
        _ => {}
    }
}

unsafe extern "system" fn wnd_proc(
    hwnd: HWND,
    msg: UINT,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    match msg {
        WM_TRAYICON => {
            let event = (l_param as u32) & 0xFFFF;
            if event == WM_RBUTTONUP || event == WM_CONTEXTMENU {
                show_context_menu(hwnd);
            } else if event == WM_LBUTTONDBLCLK {
                APP_HANDLE.with(|cell| {
                    if let Some(app) = cell.borrow().as_ref() {
                        toggle_main_window(app);
                    }
                });
            }
            0
        }
        WM_HOTKEY => {
            if w_param == HOTKEY_ID as usize {
                APP_HANDLE.with(|cell| {
                    if let Some(app) = cell.borrow().as_ref() {
                        show_main_window(app);
                    }
                });
            }
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, w_param, l_param),
    }
}

pub fn init(app_handle: AppHandle) {
    std::thread::spawn(move || unsafe {
        APP_HANDLE.with(|cell| {
            *cell.borrow_mut() = Some(app_handle);
        });

        let class_name = wide_null("CifraTrayWindow");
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
        RegisterClassExW(&wc);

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
            return;
        }

        let icon = LoadIconW(null_mut(), IDI_APPLICATION);
        let nid = make_notify_icon_data(hwnd, icon);
        Shell_NotifyIconW(NIM_ADD, &nid);
        RegisterHotKey(hwnd, HOTKEY_ID, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_C);

        let mut msg = MSG {
            hwnd: null_mut(),
            message: 0,
            w_param: 0,
            l_param: 0,
            time: 0,
            pt: POINT { x: 0, y: 0 },
        };
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        Shell_NotifyIconW(NIM_DELETE, &nid);
        UnregisterHotKey(hwnd, HOTKEY_ID);
        DestroyWindow(hwnd);
        APP_HANDLE.with(|cell| {
            *cell.borrow_mut() = None;
        });
    });
}

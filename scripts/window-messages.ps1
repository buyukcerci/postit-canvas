# Does to the windows of one process what Windows does: clicks on the tray icon
# and its menu, and the end of the session. A real mouse would need the tray to
# be in view and would get in the way of the user.
# With -Desktop the process is on that desktop, see hidden-desktop.ps1.
param([int]$ProcessId, [string]$Action, [string]$Desktop)
$ErrorActionPreference = "Stop"

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Windows {
    delegate bool Visit(IntPtr window, IntPtr extra);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr extra);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desktop);

    public static bool GoTo(string desktop) {
        const uint genericAll = 0x10000000;
        return SetThreadDesktop(OpenDesktop(desktop, 0, false, genericAll));
    }

    public static IntPtr Find(int process, string className, string title) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((window, extra) => {
            int owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner != process) return true;
            var name = new StringBuilder(256);
            var text = new StringBuilder(256);
            GetClassName(window, name, 256);
            GetWindowText(window, text, 256);
            if (className != null && name.ToString() != className) return true;
            if (title != null && text.ToString() != title) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }
}
"@

# Windows and messages are only found and accepted within one desktop.
if ($Desktop -and -not [Windows]::GoTo($Desktop)) { throw "the desktop $Desktop cannot be used" }

$main = [Windows]::Find($ProcessId, "Tauri Window", "Postit Canvas")
$tray = [Windows]::Find($ProcessId, "tray_icon_app", $null)
if ($main -eq 0) { throw "the app has no main window" }
if ($tray -eq 0) { throw "the app has no tray icon" }

function Send-Message($window, $message, $wParam, $lParam) {
    if (-not [Windows]::PostMessage($window, $message, [IntPtr]$wParam, [IntPtr]$lParam)) {
        throw "the message was not accepted"
    }
}

switch ($Action) {
    "is-visible" { [Windows]::IsWindowVisible($main) }
    # The message of the tray-icon crate for its icon, with WM_LBUTTONUP.
    "click-icon" { Send-Message $tray 6002 0 0x0202 }
    # WM_COMMAND with the numbers that the muda crate gives to the items of the menu.
    "choose-open" { Send-Message $tray 0x0111 1000 0 }
    "choose-quit" { Send-Message $tray 0x0111 1001 0 }
    # WM_ENDSESSION. Windows sends it to every window; the tao crate listens in this one.
    "end-session" {
        $listener = [Windows]::Find($ProcessId, "Tao Thread Event Target", $null)
        if ($listener -eq 0) { throw "the app has no window that listens" }
        Send-Message $listener 0x0016 1 0
    }
    default { throw "unknown action $Action" }
}

# Does to the windows of one process what Windows does: clicks on the tray icon
# and its menu, answers in a file window, and the end of the session. A real mouse
# would need the tray to be in view and would get in the way of the user.
# With -Desktop the process is on that desktop, see hidden-desktop.ps1.
param([int]$ProcessId, [string]$Action, [string]$Desktop, [string]$Path)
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

    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr extra);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr size, StringBuilder text);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr undo, string text);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr start, IntPtr end);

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

    // The field for the name in a file window: 1001 for saving, 1148 for opening.
    public static IntPtr FindNameField(IntPtr dialog) {
        IntPtr found = IntPtr.Zero;
        EnumChildWindows(dialog, (window, extra) => {
            var name = new StringBuilder(256);
            GetClassName(window, name, 256);
            var id = GetDlgCtrlID(window);
            if (name.ToString() != "Edit" || (id != 1001 && id != 1148)) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    public static string GetText(IntPtr field) {
        var text = new StringBuilder(1024);
        SendMessage(field, 0x000D, new IntPtr(1024), text);
        return text.ToString();
    }

    // WM_GETICON
    public static IntPtr GetIcon(IntPtr window, int kind) {
        return SendMessage(window, 0x007F, new IntPtr(kind), IntPtr.Zero);
    }

    // Selects everything and replaces it, like a paste. The file window does not take
    // notice of WM_SETTEXT and would use the old name.
    public static void Paste(IntPtr field, string text) {
        SendMessage(field, 0x00B1, IntPtr.Zero, new IntPtr(-1));
        SendMessage(field, 0x00C2, new IntPtr(1), text);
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

# The file window and its field for the name, as soon as they are there.
function Wait-FileWindow {
    for ($attempt = 0; $attempt -lt 100; $attempt++) {
        # A plain $null would look for a window without a title.
        $dialog = [Windows]::Find($ProcessId, "#32770", [NullString]::Value)
        if ($dialog -ne 0 -and [Windows]::IsWindowVisible($dialog)) {
            $field = [Windows]::FindNameField($dialog)
            if ($field -ne 0) { return @{ Dialog = $dialog; Field = $field } }
        }
        Start-Sleep -Milliseconds 100
    }
    throw "no file window has opened"
}

switch ($Action) {
    # WM_CLOSE
    "close" { Send-Message $main 0x0010 0 0 }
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
    # The sizes of the small and the large icon, and whether both are the pictures in the file.
    "compare-icons" {
        Add-Type -AssemblyName System.Drawing
        foreach ($kind in 0, 1) {
            $handle = [Windows]::GetIcon($main, $kind)
            if ($handle -eq 0) { "none"; continue }
            $shown = [Drawing.Icon]::FromHandle($handle).ToBitmap()
            $size = $shown.Width
            $drawn = (New-Object Drawing.Icon $Path, $size, $size).ToBitmap()
            $same = $drawn.Width -eq $size
            for ($i = 0; $same -and $i -lt $size * $size; $i++) {
                $x = $i % $size
                $y = [Math]::Floor($i / $size)
                $same = $shown.GetPixel($x, $y) -eq $drawn.GetPixel($x, $y)
            }
            if ($same) { "$size" } else { "$size, another picture" }
        }
    }
    "file-name" { [Windows]::GetText((Wait-FileWindow).Field) }
    # WM_COMMAND with IDOK or IDCANCEL, like a click on the button.
    "choose-file" {
        $window = Wait-FileWindow
        [Windows]::Paste($window.Field, $Path)
        Send-Message $window.Dialog 0x0111 1 0
    }
    "cancel-file" { Send-Message (Wait-FileWindow).Dialog 0x0111 2 0 }
    default { throw "unknown action $Action" }
}

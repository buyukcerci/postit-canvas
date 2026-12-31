# Runs a program on a desktop of its own, which Windows never shows. Nothing of it
# can appear on the screen or take the focus. Prints the process id, ends together
# with the program and has the same exit code. Closing the input ends the program at
# once, and the letter c in it closes the main window like a click on its X.
param([string]$Exe, [string]$Desktop)
$ErrorActionPreference = "Stop"

Add-Type @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class HiddenDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo {
        public int size; public string reserved; public string desktop; public string title;
        public int x, y, width, height, columns, rows, fill, flags;
        public short show, reservedSize; public IntPtr reservedData, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public IntPtr process, thread; public int processId, threadId; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string exe, string command, IntPtr processSecurity, IntPtr threadSecurity,
        bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo info);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out int code);

    delegate bool Visit(IntPtr window, IntPtr extra);
    [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr extra);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    // Windows adds windows of its own to the process, and one of those may come first.
    static void CloseWindow(int process) {
        const uint close = 0x0010;
        EnumWindows((window, extra) => {
            int owner;
            GetWindowThreadProcessId(window, out owner);
            var name = new StringBuilder(256);
            GetClassName(window, name, 256);
            if (owner != process || name.ToString() != "Tauri Window") return true;
            PostMessage(window, close, IntPtr.Zero, IntPtr.Zero);
            return false;
        }, IntPtr.Zero);
    }

    public static int Run(string exe, string name) {
        const uint genericAll = 0x10000000, timeout = 0x102;
        // Opens the desktop when it is there already.
        var desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, genericAll, IntPtr.Zero);
        // Windows are only found within one desktop.
        if (desktop == IntPtr.Zero || !SetThreadDesktop(desktop)) throw new Win32Exception();
        var startup = new StartupInfo { desktop = name };
        startup.size = Marshal.SizeOf(startup);
        ProcessInfo info;
        if (!CreateProcess(exe, null, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref startup, out info))
            throw new Win32Exception();
        Console.Out.WriteLine(info.processId);
        Console.Out.Flush();
        var input = Console.OpenStandardInput();
        var letter = new byte[1];
        var read = input.ReadAsync(letter, 0, 1);
        while (WaitForSingleObject(info.process, 50) == timeout) {
            if (!read.IsCompleted) continue;
            if (read.Result == 0) TerminateProcess(info.process, 1);
            else {
                if (letter[0] == 'c') CloseWindow(info.processId);
                read = input.ReadAsync(letter, 0, 1);
            }
        }
        int code;
        GetExitCodeProcess(info.process, out code);
        return code;
    }
}
"@

exit [HiddenDesktop]::Run($Exe, $Desktop)

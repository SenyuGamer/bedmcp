# bedmcp's virtual gamepad: an Xbox 360 pad on the ViGEmBus driver, driven by JSON lines on stdin.
# Each line is one request; each gets one JSON line back on stdout.
#   {"op":"plug"}                      -> {"ok":true,"serial":1,"user":0}
#   {"op":"report","buttons":4096,"lt":0,"rt":0,"lx":0,"ly":0,"rx":0,"ry":0}
#   {"op":"unplug"}
# The pad goes away when this process ends (the bus drops the targets of a closed handle).
# Protocol: ViGEmBus's BusShared.h (ViGEmClient, MIT), talked to directly with DeviceIoControl.
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class BedmcpPad {
  [StructLayout(LayoutKind.Sequential)] struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid g; public int flags; public IntPtr reserved; }
  [DllImport("setupapi.dll", SetLastError = true)] static extern IntPtr SetupDiGetClassDevs(ref Guid g, IntPtr e, IntPtr h, int flags);
  [DllImport("setupapi.dll", SetLastError = true)] static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr info, ref Guid g, int i, ref SP_DEVICE_INTERFACE_DATA d);
  [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref SP_DEVICE_INTERFACE_DATA d, IntPtr detail, int size, out int need, IntPtr info);
  [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern SafeFileHandle CreateFile(string n, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool DeviceIoControl(SafeFileHandle h, uint code, byte[] inb, int inn, byte[] outb, int outn, out int got, IntPtr ov);
  [DllImport("xinput1_4.dll")] static extern int XInputGetState(int user, byte[] state);

  static readonly Guid BUS = new Guid("96E42B22-F5E9-42F8-B043-ED0F932F014F");
  static uint W(int i) { return (0x2Au << 16) | (2u << 14) | ((uint)(0x801 + i) << 2); }
  static readonly uint PLUGIN = W(0x000), UNPLUG = W(0x001), CHECK = W(0x002), READY = W(0x003), REPORT = W(0x201);

  static SafeFileHandle bus;
  public static int Serial;

  static string BusPath() {
    Guid g = BUS;
    IntPtr set = SetupDiGetClassDevs(ref g, IntPtr.Zero, IntPtr.Zero, 0x12); // PRESENT | DEVICEINTERFACE
    try {
      var d = new SP_DEVICE_INTERFACE_DATA(); d.cbSize = Marshal.SizeOf(d);
      if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref g, 0, ref d)) return null;
      int need; SetupDiGetDeviceInterfaceDetail(set, ref d, IntPtr.Zero, 0, out need, IntPtr.Zero);
      IntPtr buf = Marshal.AllocHGlobal(need);
      try {
        Marshal.WriteInt32(buf, IntPtr.Size == 8 ? 8 : 6);
        if (!SetupDiGetDeviceInterfaceDetail(set, ref d, buf, need, out need, IntPtr.Zero)) return null;
        return Marshal.PtrToStringUni(buf + 4);
      } finally { Marshal.FreeHGlobal(buf); }
    } finally { SetupDiDestroyDeviceInfoList(set); }
  }
  static bool Io(uint code, params uint[] words) { return Io(code, Pack(words)); }
  static bool Io(uint code, byte[] b) { int got; return DeviceIoControl(bus, code, b, b.Length, null, 0, out got, IntPtr.Zero); }
  static byte[] Pack(uint[] w) { var b = new byte[w.Length * 4]; for (int i = 0; i < w.Length; i++) BitConverter.GetBytes(w[i]).CopyTo(b, i * 4); return b; }

  public static string Open() {
    if (bus != null) return null;
    string p = BusPath();
    if (p == null) return "the ViGEmBus driver is not installed (https://github.com/nefarius/ViGEmBus/releases)";
    bus = CreateFile(p, 0xC0000000, 3, IntPtr.Zero, 3, 0x80, IntPtr.Zero);
    if (bus.IsInvalid) { int e = Marshal.GetLastWin32Error(); bus = null; return "could not open the ViGEmBus driver (error " + e + ")"; }
    if (!Io(CHECK, 8, 1)) { int e = Marshal.GetLastWin32Error(); bus.Close(); bus = null; return "the ViGEmBus driver is a version this helper does not speak (error " + e + ")"; }
    return null;
  }
  // Plugs an Xbox 360 pad in on the first free serial number. Returns the error, or null.
  public static string Plug() {
    if (Serial != 0) return null;
    string err = Open(); if (err != null) return err;
    for (uint s = 1; s < 32; s++) {
      var b = new byte[16];
      BitConverter.GetBytes(16u).CopyTo(b, 0); BitConverter.GetBytes(s).CopyTo(b, 4); BitConverter.GetBytes(0u).CopyTo(b, 8);
      BitConverter.GetBytes((ushort)0x045E).CopyTo(b, 12); BitConverter.GetBytes((ushort)0x028E).CopyTo(b, 14);
      if (Io(PLUGIN, b)) { Serial = (int)s; Io(READY, 8, s); return null; }
    }
    return "ViGEmBus plugged no pad (error " + Marshal.GetLastWin32Error() + ")";
  }
  public static string Unplug() {
    if (Serial == 0) return null;
    bool ok = Io(UNPLUG, 8, (uint)Serial); Serial = 0;
    return ok ? null : "unplug failed (error " + Marshal.GetLastWin32Error() + ")";
  }
  public static string Report(int buttons, int lt, int rt, int lx, int ly, int rx, int ry) {
    if (Serial == 0) return "no pad plugged in";
    var b = new byte[20];
    BitConverter.GetBytes(20u).CopyTo(b, 0); BitConverter.GetBytes((uint)Serial).CopyTo(b, 4);
    BitConverter.GetBytes((ushort)buttons).CopyTo(b, 8); b[10] = (byte)lt; b[11] = (byte)rt;
    BitConverter.GetBytes((short)lx).CopyTo(b, 12); BitConverter.GetBytes((short)ly).CopyTo(b, 14);
    BitConverter.GetBytes((short)rx).CopyTo(b, 16); BitConverter.GetBytes((short)ry).CopyTo(b, 18);
    return Io(REPORT, b) ? null : "report failed (error " + Marshal.GetLastWin32Error() + ")";
  }
  // The XInput user index (0-3) whose left trigger reads this value, or -1: for checking the pad is seen.
  public static int SeenAs(int lt) {
    var st = new byte[16];
    for (int u = 0; u < 4; u++) if (XInputGetState(u, st) == 0 && st[6] == lt) return u;
    return -1;
  }
}
"@


function Send-Reply($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Get-Num($q, $n) { if ($null -ne $q.$n) { [int]$q.$n } else { 0 } }

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    switch ($q.op) {
      'plug' {
        $e = [BedmcpPad]::Plug()
        if ($e) { Send-Reply @{ error = $e }; break }
        # XInput sees the pad once Windows has set it up: wait for a left trigger value too small for
        # any game's dead zone.
        $user = -1
        for ($i = 0; $i -lt 30 -and $user -lt 0; $i++) { [void][BedmcpPad]::Report(0, 7, 0, 0, 0, 0, 0); Start-Sleep -Milliseconds 100; $user = [BedmcpPad]::SeenAs(7) }
        [void][BedmcpPad]::Report(0, 0, 0, 0, 0, 0, 0)
        Send-Reply @{ ok = $true; serial = [BedmcpPad]::Serial; user = $user }
      }
      'report' {
        $e = [BedmcpPad]::Report((Get-Num $q 'buttons'), (Get-Num $q 'lt'), (Get-Num $q 'rt'), (Get-Num $q 'lx'), (Get-Num $q 'ly'), (Get-Num $q 'rx'), (Get-Num $q 'ry'))
        if ($e) { Send-Reply @{ error = $e } } else { Send-Reply @{ ok = $true } }
      }
      'unplug' { $e = [BedmcpPad]::Unplug(); if ($e) { Send-Reply @{ error = $e } } else { Send-Reply @{ ok = $true } } }
      default { Send-Reply @{ error = "unknown op $($q.op)" } }
    }
  } catch { Send-Reply @{ error = $_.Exception.Message } }
}
[void][BedmcpPad]::Unplug()

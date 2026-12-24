# Lets Windows Error Reporting see the browser's processes crash, for `scripts/browser-crashes.ts`.
#
# Node sets SEM_NOGPFAULTERRORBOX in its own error mode, every process it starts inherits it, and a process that has it set ends on a crash without a report. This clears it in every process running from Playwright's browser directory, for as long as the job lasts, and names each on its output: a process can set its mode again as it starts, so each is read on every pass, and only one that crashes before the next pass is missed.
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Native -Name Process -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(int access, bool inherit, int id);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
[DllImport("ntdll.dll")] public static extern int NtQueryInformationProcess(IntPtr process, int kind, ref int value, int length, IntPtr written);
[DllImport("ntdll.dll")] public static extern int NtSetInformationProcess(IntPtr process, int kind, ref int value, int length);
'@
$queryAndSetInformation = 0x0600
$defaultHardErrorMode = 12
$noFaultReport = 0x0002
$intervalMs = 100
while ($true) {
  foreach ($process in Get-Process) {
    if ($process.Path -notlike '*\ms-playwright\*') { continue }
    $handle = [Native.Process]::OpenProcess($queryAndSetInformation, $false, $process.Id)
    # A process that ended since it was listed has no handle.
    if ($handle -eq [IntPtr]::Zero) { continue }
    $mode = 0
    $status = [Native.Process]::NtQueryInformationProcess($handle, $defaultHardErrorMode, [ref]$mode, 4, [IntPtr]::Zero)
    if ($status -eq 0 -and ($mode -band $noFaultReport) -ne 0) {
      $mode = $mode -band (-bnot $noFaultReport)
      $status = [Native.Process]::NtSetInformationProcess($handle, $defaultHardErrorMode, [ref]$mode, 4)
      Write-Output "$($process.Id) $($process.ProcessName): status $status"
    }
    [Native.Process]::CloseHandle($handle) | Out-Null
  }
  Start-Sleep -Milliseconds $intervalMs
}

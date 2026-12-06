# EndZone Android dev on Windows (Cursor / VS Code terminal or PowerShell):
# - finds the Android SDK, the newest NDK and adb (ANDROID_HOME / NDK_HOME override)
# - uses the phone on USB first (e.g. the S26 Ultra); starts an emulator only when no device
#   is online and an AVD exists (ANDROID_AVD picks one)
# - checks that Vite's ports 1420 / 1421 are free
# - adb reverse maps the phone's localhost:1420/1421 to this PC (Vite + HMR)
# - runs `tauri android dev --host 127.0.0.1`, so the WebView loads through adb reverse
#
# Phone on the same Wi-Fi instead of USB: npm run tauri -- android dev --host
$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $repoRoot

if (-not $env:ANDROID_HOME) {
  $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA "Android\Sdk"
}
if (-not $env:NDK_HOME) {
  $ndkRoot = Join-Path $env:ANDROID_HOME "ndk"
  if (Test-Path $ndkRoot) {
    $env:NDK_HOME = (
      Get-ChildItem $ndkRoot -Directory |
        Sort-Object { [version]($_.Name -replace '[^0-9.]', '') } -Descending |
        Select-Object -First 1 -ExpandProperty FullName
    )
  }
}
if (-not $env:JAVA_HOME) {
  $studioJbr = "C:\Program Files\Android\Android Studio\jbr"
  if (Test-Path $studioJbr) { $env:JAVA_HOME = $studioJbr }
}

$toolPaths = @(
  "C:\Program Files\nodejs",
  (Join-Path $env:USERPROFILE ".cargo\bin"),
  (Join-Path $env:ANDROID_HOME "platform-tools"),
  (Join-Path $env:ANDROID_HOME "emulator")
)
if ($env:JAVA_HOME) { $toolPaths += Join-Path $env:JAVA_HOME "bin" }
if ($env:NDK_HOME) {
  $toolPaths += Join-Path $env:NDK_HOME "toolchains\llvm\prebuilt\windows-x86_64\bin"
}
$toolPaths = $toolPaths | Where-Object { $_ -and (Test-Path $_) }
if ($toolPaths.Count -gt 0) {
  $env:PATH = ($toolPaths + $env:PATH) -join ";"
}

$adb = Join-Path $env:ANDROID_HOME "platform-tools\adb.exe"
if (-not (Test-Path $adb)) {
  throw "adb not found at $adb. Install 'Android SDK Platform-Tools' in Android Studio's SDK Manager."
}

function Assert-PortFree([int] $Port) {
  $listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if (-not $listeners) { return }
  $pids = $listeners | Select-Object -ExpandProperty OwningProcess -Unique
  $names = foreach ($procId in $pids) {
    try {
      $p = Get-Process -Id $procId -ErrorAction Stop
      "{0} (pid {1})" -f $p.ProcessName, $procId
    } catch {
      "pid $procId"
    }
  }
  throw ("Port {0} is already in use by: {1}. Stop it (an old `npm run dev`?), then retry." -f $Port, ($names -join ", "))
}

function Get-OnlineDevices {
  # Physical phones first, then emulators.
  $all = & $adb devices |
    Select-String -Pattern "\sdevice$" |
    ForEach-Object { ($_ -split "\s+")[0] } |
    Where-Object { $_ -and $_ -ne "List" }
  @($all | Where-Object { $_ -notlike "emulator-*" }) + @($all | Where-Object { $_ -like "emulator-*" })
}

function Start-EmulatorIfNeeded {
  $online = @(Get-OnlineDevices)
  if ($online.Count -gt 0) {
    Write-Host ("Using device: {0}" -f $online[0])
    return
  }
  $emulator = Join-Path $env:ANDROID_HOME "emulator\emulator.exe"
  $avds = @()
  if (Test-Path $emulator) { $avds = @(& $emulator -list-avds 2>$null | Where-Object { $_.Trim() }) }
  if ($avds.Count -eq 0) {
    throw "No phone online. Plug in the phone with USB debugging on, accept the prompt on the phone, and check 'adb devices'."
  }
  $avd = if ($env:ANDROID_AVD) { $env:ANDROID_AVD } else { $avds[0] }
  $gpu = if ($env:ANDROID_EMULATOR_GPU) { $env:ANDROID_EMULATOR_GPU } else { "swiftshader_indirect" }
  Write-Host "No phone online. Starting emulator '$avd' (-gpu $gpu)..."
  Start-Process -FilePath $emulator -ArgumentList @("-avd", $avd, "-gpu", $gpu) -WindowStyle Normal | Out-Null
  & $adb wait-for-device
  $deadline = (Get-Date).AddSeconds(180)
  while ((Get-Date) -lt $deadline) {
    $boot = (& $adb shell getprop sys.boot_completed 2>$null | Out-String).Trim()
    if ($boot -eq "1") { return }
    Start-Sleep -Seconds 2
  }
  throw "The emulator didn't finish booting in 180 s."
}

Start-EmulatorIfNeeded

Write-Host "Checking Vite ports 1420 / 1421..."
Assert-PortFree 1420
Assert-PortFree 1421

Write-Host "adb reverse for Vite (1420) and HMR (1421)..."
& $adb reverse --remove-all 2>$null
& $adb reverse tcp:1420 tcp:1420
& $adb reverse tcp:1421 tcp:1421
& $adb reverse --list

Write-Host "Starting Tauri Android dev on 127.0.0.1 (through adb reverse)."
npm run tauri -- android dev --host 127.0.0.1

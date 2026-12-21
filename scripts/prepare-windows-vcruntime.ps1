[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('x64', 'arm64')]
  [string]$Arch,

  [ValidateSet('official', 'agent')]
  [string]$Edition = 'official'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$RequiredDlls = @(
  @{ Id = 'VcRuntime140Dll'; FileName = 'vcruntime140.dll' },
  @{ Id = 'VcRuntime140_1Dll'; FileName = 'vcruntime140_1.dll' },
  @{ Id = 'Msvcp140Dll'; FileName = 'msvcp140.dll' }
)

$ComponentGuids = @{
  official = @{
    x64 = @{
      VcRuntime140Dll   = 'E69DD862-078B-49F8-95FE-294CF7CB0358'
      VcRuntime140_1Dll = '9DA0C7A2-F28F-4108-8DBC-79BF9946B25B'
      Msvcp140Dll       = '091ABC85-6B09-418A-A81A-264106B894E8'
    }
    arm64 = @{
      VcRuntime140Dll   = '4758B99C-6000-4DFB-BA2B-2161C2377DA8'
      VcRuntime140_1Dll = 'C519421D-BC32-4AB6-8A00-DEB0324AF511'
      Msvcp140Dll       = '1C2E389E-35EA-44AB-80B3-5EE335C7F98D'
    }
  }
  agent = @{
    x64 = @{
      VcRuntime140Dll   = '89EF061B-0F76-430B-9718-DEA712BA2408'
      VcRuntime140_1Dll = 'C95399DD-C177-4187-A9FE-C36757CEFF34'
      Msvcp140Dll       = 'D8F951B3-A887-498A-8AA8-6C5A6932351F'
    }
    arm64 = @{
      VcRuntime140Dll   = 'BA7FA5AD-F6FA-4F77-B1F3-51993E15C26C'
      VcRuntime140_1Dll = 'FB694A90-AF93-4696-91C1-451B9CC117E4'
      Msvcp140Dll       = 'FE93623E-8CEE-451D-AB01-4EBF41A3FBA1'
    }
  }
}

$ExpectedMachine = if ($Arch -eq 'arm64') { 0xAA64 } else { 0x8664 }
$ProductName = if ($Edition -eq 'agent') { 'OiOi-GPT' } else { 'OiOi-Codex' }

function Test-PeMachineArch {
  param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,
    [Parameter(Mandatory = $true)]
    [int]$Expected
  )

  if (-not (Test-Path -LiteralPath $FilePath -PathType Leaf)) {
    return [pscustomobject]@{ Valid = $false; Match = $false; Machine = 0 }
  }

  $fs = $null
  try {
    $fs = [System.IO.File]::Open($FilePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    if ($fs.Length -lt 64) {
      return [pscustomobject]@{ Valid = $false; Match = $false; Machine = 0 }
    }

    $dosHeader = New-Object byte[] 64
    $readDos = $fs.Read($dosHeader, 0, 64)
    if ($readDos -lt 64 -or $dosHeader[0] -ne 0x4D -or $dosHeader[1] -ne 0x5A) {
      return [pscustomobject]@{ Valid = $false; Match = $false; Machine = 0 }
    }

    $peOffset = [System.BitConverter]::ToInt32($dosHeader, 0x3C)
    if ($peOffset -lt 0 -or ($peOffset + 6) -gt $fs.Length) {
      return [pscustomobject]@{ Valid = $false; Match = $false; Machine = 0 }
    }

    [void]$fs.Seek($peOffset, [System.IO.SeekOrigin]::Begin)
    $peHeader = New-Object byte[] 6
    $readPe = $fs.Read($peHeader, 0, 6)
    if (
      $readPe -lt 6 -or
      $peHeader[0] -ne 0x50 -or
      $peHeader[1] -ne 0x45 -or
      $peHeader[2] -ne 0x00 -or
      $peHeader[3] -ne 0x00
    ) {
      return [pscustomobject]@{ Valid = $false; Match = $false; Machine = 0 }
    }

    $machine = [int][System.BitConverter]::ToUInt16($peHeader, 4)
    return [pscustomobject]@{
      Valid   = $true
      Match   = ($machine -eq $Expected)
      Machine = $machine
    }
  } finally {
    if ($null -ne $fs) {
      $fs.Dispose()
    }
  }
}

function Add-CrtCandidatesFromRoot {
  param(
    [Parameter(Mandatory = $true)]
    [AllowEmptyCollection()]
    [System.Collections.Generic.List[string]]$List,
    [string]$RedistRoot
  )

  if (-not $RedistRoot -or -not (Test-Path -LiteralPath $RedistRoot -PathType Container)) {
    return
  }

  $directPatterns = @(
    (Join-Path $RedistRoot "$Arch\Microsoft.VC*.CRT"),
    (Join-Path $RedistRoot "onecore\$Arch\Microsoft.VC*.CRT")
  )
  foreach ($pattern in $directPatterns) {
    Get-ChildItem -Path $pattern -Directory -ErrorAction SilentlyContinue |
      Sort-Object FullName -Descending |
      ForEach-Object { $List.Add($_.FullName) }
  }
}

function Add-CrtCandidatesFromVsInstall {
  param(
    [Parameter(Mandatory = $true)]
    [AllowEmptyCollection()]
    [System.Collections.Generic.List[string]]$List,
    [string]$VsInstallPath
  )

  if (-not $VsInstallPath) { return }
  $msvcRedistBase = Join-Path $VsInstallPath 'VC\Redist\MSVC'
  if (-not (Test-Path -LiteralPath $msvcRedistBase -PathType Container)) { return }

  Get-ChildItem -LiteralPath $msvcRedistBase -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    ForEach-Object { Add-CrtCandidatesFromRoot -List $List -RedistRoot $_.FullName }
}

$candidateDirs = [System.Collections.Generic.List[string]]::new()

# 1. Explicit VCToolsRedistDir environment variable
$vcToolsRedistDir = [System.Environment]::GetEnvironmentVariable('VCToolsRedistDir')
if (-not [string]::IsNullOrWhiteSpace($vcToolsRedistDir)) {
  Add-CrtCandidatesFromRoot -List $candidateDirs -RedistRoot $vcToolsRedistDir
}

$programFilesX86 = [System.Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$programFiles = [System.Environment]::GetEnvironmentVariable('ProgramFiles')
$systemRoot = [System.Environment]::GetEnvironmentVariable('SystemRoot')

# 2. Discover Visual Studio installations via vswhere.exe
$vswhereCandidates = @()
if (-not [string]::IsNullOrWhiteSpace($programFilesX86)) {
  $vswhereCandidates += (Join-Path $programFilesX86 'Microsoft Visual Studio\Installer\vswhere.exe')
}
if (-not [string]::IsNullOrWhiteSpace($programFiles)) {
  $vswhereCandidates += (Join-Path $programFiles 'Microsoft Visual Studio\Installer\vswhere.exe')
}
foreach ($vswhere in $vswhereCandidates) {
  if (Test-Path -LiteralPath $vswhere -PathType Leaf) {
    $vsPaths = $null
    try {
      $vsPaths = & $vswhere -all -prerelease -products * -property installationPath 2>$null
    } catch {
      $vsPaths = $null
    }
    if ($vsPaths) {
      foreach ($vsPath in ($vsPaths | Sort-Object -Descending -Unique)) {
        Add-CrtCandidatesFromVsInstall -List $candidateDirs -VsInstallPath $vsPath
      }
    }
  }
}

# 3. Direct scan of standard Visual Studio install directories
$vsRoots = @()
if (-not [string]::IsNullOrWhiteSpace($programFiles)) {
  $vsRoots += (Join-Path $programFiles 'Microsoft Visual Studio')
}
if (-not [string]::IsNullOrWhiteSpace($programFilesX86)) {
  $vsRoots += (Join-Path $programFilesX86 'Microsoft Visual Studio')
}
foreach ($vsRoot in $vsRoots) {
  if (-not (Test-Path -LiteralPath $vsRoot -PathType Container)) { continue }
  Get-ChildItem -LiteralPath $vsRoot -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    ForEach-Object {
      Get-ChildItem -LiteralPath $_.FullName -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        ForEach-Object { Add-CrtCandidatesFromVsInstall -List $candidateDirs -VsInstallPath $_.FullName }
    }
}

# 4. Last-resort fallback: System32 (strictly gated by PE machine header validation)
if (-not [string]::IsNullOrWhiteSpace($systemRoot)) {
  $candidateDirs.Add((Join-Path $systemRoot 'System32'))
}

$seenDirs = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$selectedDir = $null
$selectedInfo = @()

foreach ($dir in $candidateDirs) {
  if (-not $seenDirs.Add($dir)) { continue }
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }

  $allMatch = $true
  $infoList = @()
  foreach ($dll in $RequiredDlls) {
    $dllFileName = $dll['FileName']
    $dllId = $dll['Id']
    $dllPath = Join-Path $dir $dllFileName
    $check = Test-PeMachineArch -FilePath $dllPath -Expected $ExpectedMachine
    if (-not $check.Valid -or -not $check.Match) {
      $allMatch = $false
      break
    }
    $size = (Get-Item -LiteralPath $dllPath).Length
    $infoList += [pscustomobject]@{
      Id       = $dllId
      FileName = $dllFileName
      Source   = $dllPath
      Size     = $size
      Machine  = ('0x{0:X4}' -f $check.Machine)
    }
  }

  if ($allMatch) {
    $selectedDir = $dir
    $selectedInfo = $infoList
    break
  }
}

if (-not $selectedDir) {
  $requiredNames = [string]::Join(', ', [string[]]@($RequiredDlls | ForEach-Object { $_['FileName'] }))
  $checkedSummary = if ($seenDirs.Count -gt 0) { [string]::Join("`n  - ", [string[]]@($seenDirs)) } else { '(none)' }
  throw "Could not locate matching $Arch VC++ runtime DLLs ($requiredNames) with PE machine 0x$($ExpectedMachine.ToString('X4')). Checked directories:`n  - $checkedSummary"
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$outDir = Join-Path $repoRoot "src-tauri\target\vcruntime-dist\$Arch"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

Write-Host "Selected VC++ CRT directory ($Edition / $Arch): $selectedDir"

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$componentLines = [System.Collections.Generic.List[string]]::new()
$componentRefLines = [System.Collections.Generic.List[string]]::new()

foreach ($item in $selectedInfo) {
  $destPath = Join-Path $outDir $item.FileName
  Copy-Item -LiteralPath $item.Source -Destination $destPath -Force
  $destCheck = Test-PeMachineArch -FilePath $destPath -Expected $ExpectedMachine
  if (-not $destCheck.Valid -or -not $destCheck.Match) {
    throw "Copied DLL failed PE machine validation: $destPath (expected 0x$($ExpectedMachine.ToString('X4')), got 0x$($destCheck.Machine.ToString('X4')))"
  }
  Write-Host ("  - {0}: {1} bytes, machine={2}, from={3}" -f $item.FileName, $item.Size, $item.Machine, $item.Source)

  $guid = $ComponentGuids[$Edition][$Arch][$item.Id]
  $escapedSource = [System.Security.SecurityElement]::Escape($destPath)
  $fileId = "File_$($item.Id)"

  $componentXml = @"
      <Component Id="$($item.Id)" Guid="$guid" Win64="yes">
        <File Id="$fileId" Name="$($item.FileName)" Source="$escapedSource" KeyPath="no" Checksum="yes" />
        <RegistryValue Root="HKCU" Key="Software\$ProductName\VcRuntime" Name="$($item.Id)" Type="integer" Value="1" KeyPath="yes" />
      </Component>
"@
  $componentLines.Add($componentXml)
  $componentRefLines.Add("      <ComponentRef Id=`"$($item.Id)`" />")
}

$componentsBlock = [string]::Join("`n", $componentLines)
$componentRefsBlock = [string]::Join("`n", $componentRefLines)

$wxsContent = @"
<?xml version="1.0" encoding="utf-8"?>
<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
  <Fragment>
    <DirectoryRef Id="INSTALLDIR">
$componentsBlock
    </DirectoryRef>
  </Fragment>
  <Fragment>
    <ComponentGroup Id="VcRuntimeDlls">
$componentRefsBlock
    </ComponentGroup>
  </Fragment>
</Wix>
"@

$wxsPath = Join-Path $outDir 'vcruntime.wxs'
[System.IO.File]::WriteAllText($wxsPath, $wxsContent, $utf8NoBom)

$configObj = @{
  bundle = @{
    windows = @{
      wix = @{
        fragmentPaths      = @($wxsPath)
        componentGroupRefs = @('VcRuntimeDlls')
      }
    }
  }
}
$configJson = $configObj | ConvertTo-Json -Depth 6
$configPath = Join-Path $outDir 'tauri.vcruntime.conf.json'
[System.IO.File]::WriteAllText($configPath, $configJson, $utf8NoBom)

Write-Host "Generated WiX fragment: $wxsPath"
Write-Host "Generated Tauri overlay config: $configPath"

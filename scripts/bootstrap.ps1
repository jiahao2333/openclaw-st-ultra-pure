param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ForwardArgs
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$PortableNodeDir = Join-Path $RepoRoot 'runtime\node'
$PortableNodeExe = Join-Path $PortableNodeDir 'node.exe'
$TargetNodeVersion = 'v24.23.0'

function Test-NodeCompatible([string]$ExePath) {
  try {
    $ver = (& $ExePath -v 2>$null).Trim()
    if ($ver -match '^v(\d+)\.(\d+)\.(\d+)') {
      $maj = [int]$Matches[1]
      $min = [int]$Matches[2]
      if (($maj -eq 24 -and $min -ge 16) -or ($maj -ge 26)) {
        return $true
      }
    }
  } catch {}
  return $false
}

$SelectedNode = $null
if (Test-Path $PortableNodeExe) {
  if (Test-NodeCompatible $PortableNodeExe) {
    $SelectedNode = $PortableNodeExe
  }
}

if (-not $SelectedNode) {
  $sysNode = Get-Command node -ErrorAction SilentlyContinue
  if ($sysNode -and (Test-NodeCompatible $sysNode.Source)) {
    $SelectedNode = $sysNode.Source
  }
}

if (-not $SelectedNode) {
  $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'x86' }
  if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $arch = 'arm64' }
  $zipName = "node-$TargetNodeVersion-win-$arch.zip"
  $url = "https://nodejs.org/dist/$TargetNodeVersion/$zipName"
  $runtimeBase = Join-Path $RepoRoot 'runtime'
  New-Item -ItemType Directory -Force -Path $runtimeBase | Out-Null
  $zipPath = Join-Path $runtimeBase $zipName

  Write-Host "[Bootstrap] OpenClaw requires Node.js >= 24.16.0." -ForegroundColor Cyan
  Write-Host "[Bootstrap] Downloading portable Node.js $TargetNodeVersion ($arch) into ./runtime/node ..." -ForegroundColor Cyan
  & curl.exe -fL --retry 3 -o $zipPath $url
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to download portable Node.js from $url"
  }

  $extractTmp = Join-Path $runtimeBase '_extract_tmp'
  if (Test-Path $extractTmp) { Remove-Item -Recurse -Force $extractTmp }
  Expand-Archive -Path $zipPath -DestinationPath $extractTmp -Force
  $innerFolder = Join-Path $extractTmp "node-$TargetNodeVersion-win-$arch"
  if (Test-Path $PortableNodeDir) { Remove-Item -Recurse -Force $PortableNodeDir }
  Move-Item -Path $innerFolder -Destination $PortableNodeDir
  Remove-Item -Recurse -Force $extractTmp -ErrorAction SilentlyContinue
  Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
  $SelectedNode = $PortableNodeExe
  Write-Host "[Bootstrap] Portable Node.js ready: $(& $SelectedNode -v)" -ForegroundColor Green
}

$env:PATH = "$(Split-Path -Parent $SelectedNode);$env:PATH"
& $SelectedNode (Join-Path $PSScriptRoot 'setup.mjs') @ForwardArgs
exit $LASTEXITCODE

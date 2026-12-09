[CmdletBinding(DefaultParameterSetName = 'Hosted')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Hosted')]
  [ValidatePattern('^[1-9][0-9]*$')][string]$CandidateRun,
  [Parameter(Mandatory, ParameterSetName = 'Hosted')]
  [ValidatePattern('^[0-9a-f]{40}$')][string]$CandidateHead,
  [Parameter(Mandatory)]
  [ValidatePattern('^[0-9a-f]{64}$')][string]$CandidateSha256,
  [Parameter(Mandatory, ParameterSetName = 'Inspect')][switch]$InspectOnly,
  [Parameter(Mandatory, ParameterSetName = 'Inspect')][string]$CandidateMsi,
  [Parameter(Mandatory, ParameterSetName = 'Inspect')][string]$PreviousMsi
)

$ErrorActionPreference = 'Stop'
$repository = 'EricWang1358/dsh-web-studyhub'
$previousTag = 'v5.6.1'
$previousName = 'StudyHub-Desktop-5.6.1-win-x64.msi'
$previousSums = 'SHA256SUMS-Desktop-5.6.1.txt'
$previousHash = '5950adc1ebcca2d1725ab072b3c13e6a0ae85b0859c620ff3abb8bc0b1f0296a'
$previousSumsHash = '724b499a2b350bcf762d17aba8f14e15de1216709b62e66657f252cff5d4f6ba'
$family = '{3D086855-AA31-5CD6-BE29-82BFA1771203}'
$applicationComponent = '{8C412B4F-79DA-5F32-A2FB-3314AE98E5C9}'

function Assert-Sha256($Path, $Expected) {
  if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) {
    throw "SHA-256 mismatch: $Path"
  }
}

function Assert-ManifestEntry($Manifest, $Path, $Expected) {
  $name = [IO.Path]::GetFileName($Path)
  $entry = @(Get-Content -LiteralPath $Manifest | Where-Object { $_ -match ('^[0-9a-f]{64}\s+\*?' + [regex]::Escape($name) + '$') })
  if ($entry.Count -ne 1 -or $entry[0].Substring(0, 64) -ne $Expected) {
    throw "Checksum manifest must contain exactly the pinned hash for $name"
  }
  Assert-Sha256 $Path $Expected
}

function Read-MsiRows($Database, $Query, $Columns) {
  $view = $Database.OpenView($Query)
  try {
    $null = $view.Execute()
    while ($record = $view.Fetch()) {
      try { [string]::Join('|', @(for ($column = 1; $column -le $Columns; $column++) { $record.StringData($column) })) }
      finally { $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($record) }
    }
  } finally {
    $null = $view.Close()
    $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($view)
  }
}

function Read-Package($Path, $Expected) {
  $absolute = (Get-Item -LiteralPath $Path).FullName
  Assert-Sha256 $absolute $Expected
  $db = $installer.OpenDatabase($absolute, 0)
  try {
    $properties = @{}
    foreach ($row in @(Read-MsiRows $db 'SELECT Property, Value FROM Property' 2)) {
      $key, $value = $row -split '\|', 2
      $properties[$key] = $value
    }
    $component = @(Read-MsiRows $db "SELECT ComponentId, Directory_, KeyPath FROM Component WHERE Component='Path'" 3)
    $directory = @(Read-MsiRows $db "SELECT Directory_Parent, DefaultDir FROM Directory WHERE Directory='INSTALLDIR'" 2)
    $file = @(Read-MsiRows $db "SELECT Component_, FileName FROM File WHERE File='Path'" 2)
    if ($properties.ProductName -ne 'StudyHub' -or $properties.UpgradeCode -ne $family -or $properties.ALLUSERS -ne '1' -or
        $properties.ProductCode -notmatch '^\{[0-9A-Fa-f-]{36}\}$' -or $properties.ProductVersion -notmatch '^\d+\.\d+\.\d+$' -or
        $properties.ContainsKey('AUTOLAUNCHAPP') -or
        $component.Count -ne 1 -or $component[0] -ne "$applicationComponent|INSTALLDIR|Path" -or
        $directory.Count -ne 1 -or $directory[0] -ne 'ProgramFiles64Folder|StudyHub' -or
        $file.Count -ne 1 -or $file[0] -notmatch '^Path\|(?:[^|]+\|)?studyhub-desktop\.exe$') {
      throw "Unexpected MSI product or installation identity: $absolute"
    }
    [pscustomobject]@{ Path = $absolute; ProductCode = $properties.ProductCode; Version = $properties.ProductVersion; Sha256 = $Expected }
  } finally {
    $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)
  }
}

function Assert-PackagePair($Current, $Previous) {
  if ($Previous.Version -ne '5.6.1' -or $Current.ProductCode -eq $Previous.ProductCode -or [version]$Current.Version -le [version]$Previous.Version) {
    throw 'Expected distinct current and pinned v5.6.1 MSI products in the same upgrade family'
  }
}

if ($InspectOnly) {
  $installer = New-Object -ComObject WindowsInstaller.Installer
  $current = Read-Package $CandidateMsi $CandidateSha256
  $previous = Read-Package $PreviousMsi $previousHash
  Assert-PackagePair $current $previous
  [ordered]@{ mode = 'read-only MSI metadata'; current = $current; previous = $previous; upgradeCode = $family; executableComponent = $applicationComponent } |
    ConvertTo-Json -Depth 4
  return
}

if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or $env:RUNNER_ARCH -cne 'X64' -or $env:GITHUB_REPOSITORY -cne $repository -or
    $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or -not $env:RUNNER_TEMP) {
  throw 'Normal MSI operations require a manually dispatched GitHub-hosted x64 Windows job in the repository'
}
$runnerTemp = (Get-Item -LiteralPath $env:RUNNER_TEMP).FullName
$root = (New-Item -ItemType Directory -Path (Join-Path $runnerTemp 'studyhub-desktop-install')).FullName
if (-not $root.StartsWith($runnerTemp.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid runner scratch path' }
$profile = Join-Path $root 'profile'
$proof = Join-Path $root 'storage.json'
$stages = Join-Path $root 'stages.jsonl'
$expectedExe = Join-Path $env:ProgramW6432 'StudyHub/studyhub-desktop.exe'
$msiexec = Join-Path $env:WINDIR 'System32/msiexec.exe'

function Write-Stage($Name, $Value) {
  [ordered]@{ stage = $Name; value = $Value } | ConvertTo-Json -Compress -Depth 6 | Add-Content -LiteralPath $stages
  Write-Host "MSI storage check: $Name"
}

function Invoke-ProbeProcess([string]$Application, [string]$Label, [int]$TimeoutSeconds, [string[]]$Arguments) {
  Write-Stage "$Label-started" @{ timeoutSeconds = $TimeoutSeconds }
  $command = Get-Command $Application -CommandType Application | Select-Object -First 1
  $start = [Diagnostics.ProcessStartInfo]::new($command.Source)
  $start.UseShellExecute = $false
  $start.RedirectStandardOutput = $true
  foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
  $timeoutMilliseconds = $TimeoutSeconds * 1000
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $process = [Diagnostics.Process]::Start($start)
  try {
    $output = $process.StandardOutput.ReadToEndAsync()
    $phase = 'process exit'
    $completed = $process.WaitForExit([int][Math]::Max(0, $timeoutMilliseconds - $clock.ElapsedMilliseconds))
    if ($completed) {
      $phase = 'stdout close'
      $completed = $output.Wait([int][Math]::Max(0, $timeoutMilliseconds - $clock.ElapsedMilliseconds))
    }
    if (-not $completed) {
      if (-not $process.HasExited) {
        try { $process.Kill($true) }
        catch [InvalidOperationException] { if (-not $process.HasExited) { throw } }
      }
      $exitConfirmed = $process.WaitForExit(5000)
      Write-Stage "$Label-timed-out" @{ phase = $phase; exitConfirmed = $exitConfirmed }
      throw "$Label timed out after $TimeoutSeconds seconds waiting for $phase"
    }
    Write-Stage "$Label-finished" @{ exit = $process.ExitCode }
    if ($process.ExitCode -ne 0) { throw "$Label failed with exit code $($process.ExitCode)" }
    return $output.GetAwaiter().GetResult()
  } finally { $process.Dispose() }
}

$run = Invoke-ProbeProcess 'gh' 'candidate-run-metadata' 45 @('api', "repos/$repository/actions/runs/$CandidateRun") | ConvertFrom-Json
if ($run.path -ne '.github/workflows/release-desktop.yml' -or $run.repository.full_name -ne $repository -or
    $run.head_repository.full_name -ne $repository -or $run.head_sha -ne $CandidateHead -or
    $run.event -ne 'workflow_dispatch' -or $run.conclusion -ne 'success') {
  throw 'Candidate must be a successful same-repository manual Desktop installer build at the pinned commit'
}
$jobs = Invoke-ProbeProcess 'gh' 'candidate-job-metadata' 45 @('api', "repos/$repository/actions/runs/$CandidateRun/jobs?per_page=100") | ConvertFrom-Json
$build = @($jobs.jobs | Where-Object { $_.name -eq 'build windows installers & portable zip' -and $_.conclusion -eq 'success' })
$release = @($jobs.jobs | Where-Object { $_.name -eq 'attach desktop assets to the release' })
$publishSteps = @($release.steps | Where-Object { $_.name -in @(
  'Attach desktop assets to the draft GitHub Release', 'Publish the release once every asset is attached'
) })
if ($build.Count -ne 1 -or $release.Count -ne 1 -or $publishSteps.Count -ne 2 -or
    @($publishSteps | Where-Object { $_.conclusion -ne 'skipped' }).Count -ne 0) {
  throw 'Candidate must have one successful installer build and both release mutation steps skipped'
}
$artifacts = Invoke-ProbeProcess 'gh' 'candidate-artifact-metadata' 45 @('api', "repos/$repository/actions/runs/$CandidateRun/artifacts") | ConvertFrom-Json
$artifact = @($artifacts.artifacts | Where-Object { $_.name -eq 'studyhub-desktop-win-x64-installers' })
if ($artifact.Count -ne 1 -or $artifact[0].expired -or $artifact[0].digest -notmatch '^sha256:[0-9a-f]{64}$') {
  throw 'Expected one unexpired Desktop installer artifact with a published digest'
}
Write-Stage 'candidate-artifact' @{ run = $CandidateRun; job = $build[0].id; commit = $CandidateHead; id = $artifact[0].id; digest = $artifact[0].digest; msiSha256 = $CandidateSha256 }
$candidateDir = Join-Path $root 'candidate'
$previousDir = Join-Path $root 'previous'
$null = Invoke-ProbeProcess 'gh' 'candidate-artifact-download' 240 @('run', 'download', $CandidateRun, '--repo', $repository, '--name', $artifact[0].name, '--dir', $candidateDir)
$null = Invoke-ProbeProcess 'gh' 'previous-release-download' 240 @('release', 'download', $previousTag, '--repo', $repository, '--pattern', $previousName, '--pattern', $previousSums, '--dir', $previousDir)
Write-Stage 'validate-package-identities-started' @{}
$msis = @(Get-ChildItem -LiteralPath $candidateDir -File -Filter 'StudyHub-Desktop-*-win-x64.msi')
$checksums = @(Get-ChildItem -LiteralPath $candidateDir -File -Filter 'SHA256SUMS-Desktop-*.txt')
if ($msis.Count -ne 1 -or $checksums.Count -ne 1) { throw 'Expected one candidate MSI and one Desktop checksum manifest' }
$oldMsi = Join-Path $previousDir $previousName
$oldSums = Join-Path $previousDir $previousSums
Assert-Sha256 $oldSums $previousSumsHash
Assert-ManifestEntry $oldSums $oldMsi $previousHash
Assert-ManifestEntry $checksums[0].FullName $msis[0].FullName $CandidateSha256
Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue

# The pinned MSIs would otherwise launch their optional WebView2 download custom action.
$webview = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$webviewKeys = @("HKLM:\SOFTWARE\WOW6432Node\$webview", "HKLM:\SOFTWARE\$webview", "HKCU:\SOFTWARE\$webview")
if (-not ($webviewKeys | Where-Object { (Get-ItemPropertyValue -LiteralPath $_ -Name pv -ErrorAction SilentlyContinue) -match '^[1-9][0-9]*\.' })) {
  throw 'The disposable runner must already have WebView2 registered'
}
$installer = New-Object -ComObject WindowsInstaller.Installer
$current = Read-Package $msis[0].FullName $CandidateSha256
$previous = Read-Package $oldMsi $previousHash
Assert-PackagePair $current $previous
Write-Stage 'package-identities' @{ current = $current; previous = $previous; upgradeCode = $family; executableComponent = $applicationComponent }

function Get-FamilyProducts {
  $products = $installer.RelatedProducts($family)
  try { foreach ($product in $products) { [string]$product } }
  finally { $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($products) }
}
function Get-RegisteredApplication($Package) {
  $products = @(Get-FamilyProducts)
  if ($products.Count -ne 1 -or $products[0] -ne $Package.ProductCode -or
      $installer.ProductState($Package.ProductCode) -ne 5 -or
      $installer.ProductInfo($Package.ProductCode, 'VersionString') -ne $Package.Version) {
    throw "Expected only StudyHub $($Package.Version) to be normally registered"
  }
  $path = $installer.ComponentPath($Package.ProductCode, $applicationComponent)
  if (-not $path -or [IO.Path]::GetFullPath($path) -ne [IO.Path]::GetFullPath($expectedExe) -or -not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Registered executable does not resolve to the default MSI product location: $path"
  }
  Write-Stage 'registered-product' @{ product = $Package.ProductCode; version = $Package.Version; componentPath = $path }
  return $path
}
function Invoke-Msi($Action, $Target, $Label) {
  $log = Join-Path $root ($Label + '.msi.log')
  Write-Stage "$Label-started" @{ log = [IO.Path]::GetFileName($log) }
  $process = Start-Process -FilePath $msiexec -ArgumentList @($Action, ('"{0}"' -f $Target), '/qn', '/norestart', '/l*v', ('"{0}"' -f $log)) -PassThru -WindowStyle Hidden
  try {
    if (-not $process.WaitForExit(120000)) {
      $process.Kill()
      throw "Windows Installer timed out for $Label"
    }
    Write-Stage $Label @{ exit = $process.ExitCode; log = [IO.Path]::GetFileName($log) }
    if ($process.ExitCode -ne 0) { throw "Windows Installer $Label failed with $($process.ExitCode); see $log" }
  } finally { $process.Dispose() }
}
function Test-PackagedStorage($Mode, $Executable) {
  $receipt = Invoke-ProbeProcess 'node' "packaged-storage-$Mode" 180 @(
    (Join-Path $PSScriptRoot 'desktop-storage-install.mjs'), $Mode, $Executable, $profile, $proof
  )
  Write-Host $receipt.Trim()
}

Write-Stage 'check-clean-registration-started' @{}
if (@(Get-FamilyProducts).Count -ne 0 -or (Test-Path -LiteralPath (Split-Path -Parent $expectedExe))) {
  throw 'Refusing to run on a machine with an existing StudyHub registration or product directory'
}
try {
  Invoke-Msi '/i' $current.Path 'install-current'
  $exe = Get-RegisteredApplication $current
  Test-PackagedStorage 'write' $exe
  Test-PackagedStorage 'read' $exe

  # The pinned old package's WiX Upgrade table covers newer related products too.
  # Keep normal MSI behavior here. An undocumented refusal must fail, even if JSON is readable.
  Invoke-Msi '/i' $previous.Path 'install-previous-over-current'
  Test-PackagedStorage 'read' (Get-RegisteredApplication $previous)

  Invoke-Msi '/i' $current.Path 'restore-current-over-previous'
  Test-PackagedStorage 'read' (Get-RegisteredApplication $current)
} catch {
  Write-Stage 'failed' @{ error = $_.Exception.Message; registeredProducts = @(Get-FamilyProducts) }
  throw
} finally {
  Write-Stage 'cleanup-started' @{}
  foreach ($code in @(Get-FamilyProducts)) {
    if ($code -notin @($current.ProductCode, $previous.ProductCode)) { throw "Unexpected related product $code; leaving it untouched" }
    Invoke-Msi '/x' $code ('uninstall-' + $code.Trim('{}'))
  }
  if (@(Get-FamilyProducts).Count -ne 0 -or (Test-Path -LiteralPath $expectedExe)) { throw 'MSI cleanup left a registered product or executable' }
}
Write-Stage 'passed' @{ normalReplacement = $true; oldReader = $true; restoredCurrent = $true; uninstalled = $true }

<#
.SYNOPSIS
  Safe 1-command launcher to re-verify and submit Conclave's 3 real upstream OSS bug reports
  (`psf/requests` + 2x `jmespath/jmespath.py`).

.DESCRIPTION
  Defaults to `-DryRun` so it NEVER posts public GitHub issues accidentally.
  After running `gh auth login`, pass `-Publish` to file the 3 verified issues.
#>
param(
  [switch]$Publish
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')

Write-Host '1. Re-verifying all 3 real upstream bugs & patches against upstream pytest...' -ForegroundColor Cyan
Push-Location $root
try {
  node contrib/real-world-bugs/verify-real-bugs.mjs
  if ($LASTEXITCODE -ne 0) { throw 'verify-real-bugs.mjs failed — aborting submission.' }
} finally {
  Pop-Location
}

Write-Host "`n2. Checking GitHub CLI authentication..." -ForegroundColor Cyan
$gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $gh) { throw 'GitHub CLI (gh) not found. Install from https://cli.github.com/' }
& $gh auth status
if ($LASTEXITCODE -ne 0) {
  Write-Host "`nYou are not logged in to GitHub CLI. Run:  gh auth login" -ForegroundColor Yellow
  exit 1
}

$issues = @(
  @{
    Repo  = 'psf/requests'
    Title = 'guess_filename() fails to filter <stdin>-style sentinel names when file.name is bytes on Python 3'
    Body  = Join-Path $PSScriptRoot '01-psf-requests-guess-filename-bytes-bug.md'
  },
  @{
    Repo  = 'jmespath/jmespath.py'
    Title = '_func_contains() raises unhandled TypeError on non-string needle and confuses bool/int ([true] contains 1)'
    Body  = Join-Path $PSScriptRoot '02-jmespath-contains-crash-and-bool-confusion.md'
  },
  @{
    Repo  = 'jmespath/jmespath.py'
    Title = 'visit_comparator() raises unhandled TypeError on mixed-type ordering comparisons (e.g. a < b with int vs str)'
    Body  = Join-Path $PSScriptRoot '03-jmespath-mixed-order-comparison-crash.md'
  }
)

foreach ($it in $issues) {
  if ($Publish) {
    Write-Host "Filing issue on $($it.Repo): $($it.Title)" -ForegroundColor Green
    & $gh issue create --repo $it.Repo --title $it.Title --body-file $it.Body
  } else {
    Write-Host "[DRY-RUN] Would run: gh issue create --repo $($it.Repo) --title `"$($it.Title)`" --body-file `"$($it.Body)`"" -ForegroundColor Yellow
  }
}

if (-not $Publish) {
  Write-Host "`nDry run complete. Re-run with -Publish to submit these 3 verified issues." -ForegroundColor Cyan
}

#Requires -Version 5.1

#  +==========================================================================+
#  |   LazySpec  -  install-vscode.ps1                                        |
#  |   Installs LazySpec's VS Code extensions in VS Code, Cursor, Windsurf    |
#  |                                                                          |
#  |   Author  : Netmedia                                                     |
#  |   Web     : https://netmedia.agency                                      |
#  |   Email   : netmedia@netmedia.hr                                         |
#  |   Product : LazySpec  -  https://github.com/netmedia/lazyspec            |
#  +==========================================================================+

<#
.SYNOPSIS
    Installs or updates the VS Code extensions of this repository - LazySpec (vscode\lazyspec.vsix) and
    netmedia.md (the newest netmedia-md\releases\netmedia.md-<version>.vsix) - in every editor built on VS Code
    found on this PC (VS Code, VS Code Insiders, Cursor, Windsurf, VSCodium), or in the ones named.

.DESCRIPTION
    The same as <editor> --install-extension <vsix> --force, for each extension and each editor found on the PATH
    or in its usual install folder; it shows the version each editor had and the one it has now. After a git
    pull: run it again to update them.

.PARAMETER Editor
    Only these: code, code-insiders, cursor, windsurf, codium.

.PARAMETER Extension
    Only these: lazyspec, md (netmedia.md).

.PARAMETER Uninstall
    Removes the extensions (netmedia.lazyspec, netmedia.md) instead.

.PARAMETER Help
    Display the usage guide and exit.

.EXAMPLE
    .\install-vscode.exe

.EXAMPLE
    .\install-vscode.exe -Editor cursor

.EXAMPLE
    .\install-vscode.exe -Extension md

.EXAMPLE
    .\install-vscode.exe -Uninstall

.NOTES
    LazySpec is a Netmedia product: https://netmedia.agency, netmedia@netmedia.hr,
    https://github.com/netmedia/lazyspec.
#>
[CmdletBinding()]
param(
    [ValidateSet('code', 'code-insiders', 'cursor', 'windsurf', 'codium')]
    [string[]]$Editor,
    [ValidateSet('lazyspec', 'md')]
    [string[]]$Extension,
    [switch]$Uninstall,
    [Alias('h')]
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

# The newest netmedia.md build in netmedia-md\releases: the newest stable, else the newest alpha or beta.
function Get-MdVsix {
    $dir = Join-Path $PSScriptRoot 'netmedia-md\releases'
    $all = @(Get-ChildItem -LiteralPath $dir -Filter 'netmedia.md-*.vsix' -File -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_.Name -match '^netmedia\.md-(\d+)\.(\d+)\.(\d+)(-(alpha|beta))?\.vsix$') {
                [pscustomobject]@{ Path = $_.FullName; Version = [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])"; Stable = -not $Matches[4] }
            } })
    $pick = @($all | Sort-Object @{ Expression = 'Stable'; Descending = $true }, @{ Expression = 'Version'; Descending = $true }) | Select-Object -First 1
    if ($pick) { return $pick.Path }
    return Join-Path $dir 'netmedia.md-<version>.vsix'
}
# The extensions: id, name, the VSIX to install, and how to build it when it's missing.
$extensions = @(
    [pscustomobject]@{ Key = 'lazyspec'; Id = 'netmedia.lazyspec'; Name = 'LazySpec'; Vsix = (Join-Path $PSScriptRoot 'vscode\lazyspec.vsix'); Build = 'cd vscode; npm install; npm run package' }
    [pscustomobject]@{ Key = 'md'; Id = 'netmedia.md'; Name = 'netmedia.md'; Vsix = (Get-MdVsix); Build = 'cd netmedia-md; npm ci; npm run package' }
) | Where-Object { -not $Extension -or $Extension -contains $_.Key }
# A VSIX's version, from its extension/package.json.
function Get-VsixVersion([string]$Path) {
    try {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead($Path)
        try {
            $entry = $zip.GetEntry('extension/package.json')
            $reader = New-Object IO.StreamReader($entry.Open())
            try { return ($reader.ReadToEnd() | ConvertFrom-Json).version } finally { $reader.Close() }
        } finally { $zip.Dispose() }
    } catch { return '?' }
}

Write-Host ''
Write-Host '  LazySpec and netmedia.md for VS Code, Cursor, Windsurf' -ForegroundColor Cyan
Write-Host '  by Netmedia  |  https://netmedia.agency' -ForegroundColor DarkGray
Write-Host ''
if ($Help) {
    Write-Host '  USAGE' -ForegroundColor White
    Write-Host '    .\install-vscode.exe                      # every editor found' -ForegroundColor Green
    Write-Host '    .\install-vscode.exe -Editor cursor       # only these (code, code-insiders, cursor, windsurf, codium)' -ForegroundColor Green
    Write-Host '    .\install-vscode.exe -Extension md        # only these (lazyspec, md)' -ForegroundColor Green
    Write-Host '    .\install-vscode.exe -Uninstall' -ForegroundColor Green
    Write-Host ''
    Write-Host '    Installs LazySpec and netmedia.md; after a git pull, run it again to update them.' -ForegroundColor DarkGray
    Write-Host ''
    exit 0
}
if (-not $Uninstall) {
    $missing = @($extensions | Where-Object { -not (Test-Path -LiteralPath $_.Vsix) })
    foreach ($x in $missing) { Write-Host "  ERROR: $($x.Vsix) isn't there ($($x.Build))." -ForegroundColor Red }
    if ($missing.Count) { exit 1 }
    foreach ($x in $extensions) { $x | Add-Member -NotePropertyName Version -NotePropertyValue (Get-VsixVersion $x.Vsix) }
}

# An editor's command line: on the PATH, else in its usual install folders (Windows, macOS).
$known = [ordered]@{
    'code'          = @{ Name = 'VS Code'; Paths = @("$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd", "$env:ProgramFiles\Microsoft VS Code\bin\code.cmd", '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code') }
    'code-insiders' = @{ Name = 'VS Code Insiders'; Paths = @("$env:LOCALAPPDATA\Programs\Microsoft VS Code Insiders\bin\code-insiders.cmd", '/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders') }
    'cursor'        = @{ Name = 'Cursor'; Paths = @("$env:LOCALAPPDATA\Programs\cursor\resources\app\bin\cursor.cmd", '/Applications/Cursor.app/Contents/Resources/app/bin/cursor') }
    'windsurf'      = @{ Name = 'Windsurf'; Paths = @("$env:LOCALAPPDATA\Programs\Windsurf\bin\windsurf.cmd", '/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf') }
    'codium'        = @{ Name = 'VSCodium'; Paths = @("$env:LOCALAPPDATA\Programs\VSCodium\bin\codium.cmd", "$env:ProgramFiles\VSCodium\bin\codium.cmd", '/Applications/VSCodium.app/Contents/Resources/app/bin/codium') }
}
$found = 0; $failed = 0
# The editors' command lines are Node: their warnings (DeprecationWarning ...) on stderr aren't errors - the
# exit code says how it went.
$ErrorActionPreference = 'Continue'
$env:NODE_OPTIONS = (("$env:NODE_OPTIONS --no-deprecation").Trim())
foreach ($cmd in $known.Keys) {
    if ($Editor -and $Editor -notcontains $cmd) { continue }
    $exe = $null
    $c = Get-Command $cmd -CommandType Application, ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { $exe = $c.Source }
    else { foreach ($p in $known[$cmd].Paths) { if ($p -and (Test-Path -LiteralPath $p)) { $exe = $p; break } } }
    if (-not $exe) { if ($Editor) { Write-Host "  - $($known[$cmd].Name): not found" -ForegroundColor Yellow }; continue }
    $found++
    # What the editor has now: "netmedia.lazyspec@0.22.2" per line.
    $had = @{}
    foreach ($l in @(& $exe --list-extensions --show-versions 2>$null)) { if ("$l" -match '^([^@\s]+)@(\S+)$') { $had[$Matches[1].ToLower()] = $Matches[2] } }
    Write-Host "  $($known[$cmd].Name)" -ForegroundColor White
    foreach ($x in $extensions) {
        $before = $had[$x.Id.ToLower()]
        if ($Uninstall) {
            if (-not $before) { Write-Host "    - $($x.Name): not installed" -ForegroundColor DarkGray; continue }
            $out = & $exe --uninstall-extension $x.Id 2>&1 | Out-String
        }
        else { $out = & $exe --install-extension $x.Vsix --force 2>&1 | Out-String }
        if ($LASTEXITCODE -eq 0) {
            if ($Uninstall) { $what = "removed ($before)" }
            elseif (-not $before) { $what = "installed $($x.Version)" }
            elseif ($before -eq $x.Version) { $what = "$($x.Version), reinstalled" }
            else { $what = "$before $([char]0x2192) $($x.Version)" }
            Write-Host "    $([char]0x2713) $($x.Name): $what" -ForegroundColor Green
        }
        else {
            $failed++
            $why = (@($out -split "`r?`n" | Where-Object { $_.Trim() -and $_ -notmatch 'DeprecationWarning|--trace-deprecation|^\s*(At |\+ |CategoryInfo|FullyQualifiedErrorId)' }) -join ' ').Trim()
            Write-Host "    $([char]0x2717) $($x.Name): $why" -ForegroundColor Red
        }
    }
}
Write-Host ''
if (-not $found) { Write-Host "  No VS Code, Cursor, Windsurf or VSCodium found. In the editor: Extensions: Install from VSIX... and pick $(@($extensions | ForEach-Object { $_.Vsix }) -join ', ')." -ForegroundColor Yellow; Write-Host ''; exit 1 }
if (-not $Uninstall -and -not $failed) { Write-Host '  Done: reload the editor''s window (Developer: Reload Window). The checklist icon in the activity bar opens LazySpec; netmedia.md opens Markdown as a document.' -ForegroundColor DarkGray; Write-Host '' }
exit [int]($failed -gt 0)

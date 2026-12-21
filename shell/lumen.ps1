# Lumen shell integration for PowerShell (5.1 and 7+). Lumen runs it with -NoExit -Command
# after the user's profile. It wraps prompt and PSConsoleHostReadLine to mark where each
# prompt, command and exit code is; every mark carries this pane's nonce.

if ($Global:__LumenLoaded -or -not $env:LUMEN_SI_NONCE) { return }
$Global:__LumenLoaded = $true
$Global:__LumenNonce = $env:LUMEN_SI_NONCE
Remove-Item Env:LUMEN_SI_NONCE -ErrorAction SilentlyContinue
$Global:__LumenRan = $false
$Global:__LumenVenv = ''
$Global:__LumenOrigPrompt = $function:prompt

function Global:__LumenOsc([string]$Body) {
    "$([char]27)]$Body$([char]7)"
}

function Global:prompt {
    $ok = $?
    $code = $global:LASTEXITCODE
    $n = $Global:__LumenNonce
    $out = ''
    if ($Global:__LumenRan) {
        $Global:__LumenRan = $false
        $exit = if ($ok) { 0 } elseif ($code -is [int] -and $code -ne 0) { $code } else { 1 }
        $out += __LumenOsc "133;D;$exit;n=$n"
    }
    $loc = $ExecutionContext.SessionState.Path.CurrentLocation
    if ($loc.Provider.Name -eq 'FileSystem') {
        $out += __LumenOsc "6973;n=$n;cwd=$([Uri]::EscapeDataString($loc.ProviderPath))"
    }
    $venv = if ($env:VIRTUAL_ENV) { $env:VIRTUAL_ENV } elseif ($env:CONDA_DEFAULT_ENV) { $env:CONDA_DEFAULT_ENV } else { '' }
    if ($venv -ne $Global:__LumenVenv) {
        $Global:__LumenVenv = $venv
        $out += __LumenOsc "6973;n=$n;venv=$([Uri]::EscapeDataString($venv))"
    }
    $inner = if ($Global:__LumenOrigPrompt) { & $Global:__LumenOrigPrompt } else { 'PS> ' }
    $global:LASTEXITCODE = $code
    $out + (__LumenOsc "133;A;n=$n") + ($inner -join '') + (__LumenOsc "133;B;n=$n")
}

if (-not (Test-Path Function:\PSConsoleHostReadLine)) {
    Import-Module PSReadLine -ErrorAction SilentlyContinue
}
if (Test-Path Function:\PSConsoleHostReadLine) {
    $Global:__LumenOrigReadLine = $function:PSConsoleHostReadLine
    function Global:PSConsoleHostReadLine {
        $line = & $Global:__LumenOrigReadLine
        if (-not [string]::IsNullOrWhiteSpace($line)) {
            $Global:__LumenRan = $true
            $n = $Global:__LumenNonce
            if ($line -match '^\s') {
                [Console]::Write((__LumenOsc "133;C;n=$n"))
            } else {
                $cmd = $line
                $t = ''
                if ($cmd.Length -gt 1200) { $cmd = $cmd.Substring(0, 1200); $t = ';t=1' }
                [Console]::Write((__LumenOsc "133;C;n=$n;cmd=$([Uri]::EscapeDataString($cmd))$t"))
            }
        }
        $line
    }
}

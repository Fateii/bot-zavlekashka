$ErrorActionPreference = 'Stop'

$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
if (-not $node -or [version]((& $node.Source --version).TrimStart('v')) -lt [version]'22.0') {
    throw 'Install Node.js 22 or newer from https://nodejs.org/ and reopen PowerShell.'
}

$ollama = (Get-Command ollama.exe -CommandType Application -ErrorAction SilentlyContinue).Source
$installedPath = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
if (-not $ollama -and -not (Test-Path -LiteralPath $installedPath)) {
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw 'Install Ollama from https://ollama.com/download/windows and rerun this script.'
    }
    winget.exe install --id Ollama.Ollama --exact --source winget --scope user
    if ($LASTEXITCODE -ne 0) {
        throw 'Ollama installation failed. Install it from https://ollama.com/download/windows and rerun.'
    }
}
if (-not $ollama) {
    $ollama = $installedPath
}

$ollamaUrl = 'http://127.0.0.1:11434'
$env:OLLAMA_HOST = '127.0.0.1:11434'
try {
    Invoke-RestMethod "$ollamaUrl/api/version" -TimeoutSec 2 | Out-Null
} catch {
    Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden
}

$tags = $null
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    try {
        $tags = Invoke-RestMethod "$ollamaUrl/api/tags" -TimeoutSec 2
        break
    } catch {
        Start-Sleep -Seconds 1
    }
}
if ($null -eq $tags) {
    throw 'Ollama is unavailable at 127.0.0.1:11434. Check that it can start.'
}

$enginePath = Join-Path $PSScriptRoot 'engine.mjs'
$model = & $node.Source --input-type=module -e 'import { pathToFileURL } from ''node:url''; console.log((await import(pathToFileURL(process.argv[1]))).model)' $enginePath
if ($LASTEXITCODE -ne 0 -or -not $model) {
    throw 'Unable to read the simulator model name.'
}
if ($tags.models.name -notcontains $model) {
    & $ollama pull $model
    if ($LASTEXITCODE -ne 0) {
        throw "Could not download $model. Check internet access and free disk space."
    }
}

& $node.Source (Join-Path $PSScriptRoot 'server.mjs')
exit $LASTEXITCODE

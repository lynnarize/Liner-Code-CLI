# Tries install.ps1 on the packed program in dist/, as if that were a release. Run package.sh first.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$version = ((& .\liner-code.exe --version) -split ' ')[3]
$work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
New-Item -ItemType Directory "$work\download\v$version" | Out-Null
Copy-Item "dist\liner-code-cli-$version-windows-x64.zip*" "$work\download\v$version"
$port = 18000 + (Get-Random 9000)
$server = Start-Process node -ArgumentList '-e', "`"require('http').createServer((q,r)=>require('fs').readFile(process.argv[1]+q.url,(e,d)=>{r.writeHead(e?404:200);r.end(d)})).listen($port,'127.0.0.1')`"", "`"$work`"" -PassThru -NoNewWindow
Start-Sleep 2
$env:LINER_CODE_RELEASES = "http://127.0.0.1:$port"
$env:LINER_CODE_VERSION = $version

function Expect($what, [bool]$ok) { if (-not $ok) { throw "FAIL $what" }; Write-Host "ok   $what" }
function Try-Install { try { & ..\install.ps1 6>&1 | Out-String } catch { "$_" } }

try {
	$usual = Join-Path $env:LOCALAPPDATA 'Programs\liner-code\liner-code.exe'
	$out = Try-Install
	Expect "a new install ($($out.Trim()))" ((Test-Path $usual) -and (& $usual --version) -eq "Liner Code Cli $version")
	Expect 'its folder is in the PATH' (([Environment]::GetEnvironmentVariable('Path', 'User') -split ';') -contains (Split-Path $usual))
	# One that runs must not keep the update out.
	$running = New-Object Diagnostics.Process
	$running.StartInfo = New-Object Diagnostics.ProcessStartInfo $usual, 'acp'
	$running.StartInfo.UseShellExecute = $false
	$running.StartInfo.RedirectStandardInput = $true
	$running.Start() | Out-Null
	Start-Sleep 1
	$before = [Environment]::GetEnvironmentVariable('Path', 'User')
	$out = Try-Install
	Expect 'an update while one runs' (($out -match 'Installed') -and -not $running.HasExited -and (Test-Path $usual))
	$running.StandardInput.Close()
	Expect 'the one that runs goes on, and ends when its input is closed' ($running.WaitForExit(5000) -and $running.ExitCode -eq 0)
	Expect 'the PATH has the folder once' ([Environment]::GetEnvironmentVariable('Path', 'User') -eq $before)
	$env:LINER_CODE_INSTALL_DIR = "$work\another folder"
	Try-Install | Out-Null
	Expect 'another folder' (Test-Path "$work\another folder\liner-code.exe")
	$env:LINER_CODE_VERSION = '0.0.0'
	Expect 'a version that is not there' ((Try-Install) -match 'could not download')
	$env:LINER_CODE_VERSION = $version
	Add-Content "$work\download\v$version\liner-code-cli-$version-windows-x64.zip" 'damage'
	$env:LINER_CODE_INSTALL_DIR = "$work\damaged"
	Expect 'a damaged download' (((Try-Install) -match 'nothing was installed') -and -not (Test-Path "$work\damaged"))
	Write-Host 'PASS'
}
finally {
	Stop-Process -Id $server.Id
	Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}

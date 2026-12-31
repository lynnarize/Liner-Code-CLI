# Installs Liner Code Cli on Windows, or updates it:
#
#   irm https://raw.githubusercontent.com/lynnarize/Liner-Code-CLI/main/install.ps1 | iex
#
# It puts one program, liner-code.exe, into %LOCALAPPDATA%\Programs\liner-code and adds that folder to your PATH. It needs no
# administrator.
#
#   LINER_CODE_INSTALL_DIR   another folder for the program, which is then not added to your PATH
#   LINER_CODE_VERSION       a certain version, such as 0.7.0, instead of the newest
#   LINER_CODE_RELEASES      where the releases are, for tests

# Everything is in a function, so that a download that breaks off does nothing, and nothing stays behind in the terminal.
function Install-LinerCode {
	$ErrorActionPreference = 'Stop'
	# Windows PowerShell shows a bar that makes downloads many times slower.
	$ProgressPreference = 'SilentlyContinue'
	[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

	# A 32-bit PowerShell says x86 and has the truth in the second name.
	$processor = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
	if ($processor -ne 'AMD64') { throw "install.ps1: there is no build for Windows on $processor, only for x86-64" }

	$releases = if ($env:LINER_CODE_RELEASES) { $env:LINER_CODE_RELEASES } else { 'https://github.com/lynnarize/Liner-Code-CLI/releases' }
	$folder = if ($env:LINER_CODE_INSTALL_DIR) { $env:LINER_CODE_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\liner-code' }
	$version = "$env:LINER_CODE_VERSION" -replace '^v', ''
	if (-not $version) {
		# GitHub names the newest release here.
		$version = (Invoke-RestMethod -UseBasicParsing 'https://api.github.com/repos/lynnarize/Liner-Code-CLI/releases/latest').tag_name -replace '^v', ''
	}
	if ($version -notmatch '^[0-9A-Za-z.-]+$') { throw "install.ps1: $version is not a version" }

	$name = "liner-code-cli-$version-windows-x64"
	$work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
	New-Item -ItemType Directory $work | Out-Null
	try {
		Write-Host "Downloading Liner Code Cli $version for windows-x64"
		foreach ($file in "$name.zip", "$name.zip.sha256") {
			try { Invoke-WebRequest -UseBasicParsing "$releases/download/v$version/$file" -OutFile (Join-Path $work $file) }
			catch { throw "install.ps1: could not download $file of version $version" }
		}
		$zip = Join-Path $work "$name.zip"
		$wanted = ((Get-Content "$zip.sha256" -Raw) -split '\s+')[0]
		if (-not $wanted -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $wanted) { throw 'install.ps1: the download is damaged; nothing was installed' }
		Expand-Archive $zip $work

		# It must run here before it replaces one that does.
		$new = Join-Path $work "$name\liner-code.exe"
		& $new --version | Out-Null
		if ($LASTEXITCODE -ne 0) { throw 'install.ps1: the program does not run on this system; nothing was installed' }
		New-Item -ItemType Directory -Force $folder | Out-Null
		$program = Join-Path $folder 'liner-code.exe'
		# Windows can't replace a program that runs, but it can rename it. The old one goes with the next update.
		Get-ChildItem $folder -Filter 'liner-code.*.old' | Remove-Item -ErrorAction SilentlyContinue
		$old = Join-Path $folder "liner-code.$([Guid]::NewGuid()).old"
		$had = Test-Path $program
		if ($had) { Move-Item $program $old }
		try { Copy-Item $new $program }
		catch {
			if ($had) { Move-Item $old $program -Force }
			throw
		}
		if ($had) { Remove-Item $old -ErrorAction SilentlyContinue }
		Write-Host "Installed $program"
	}
	finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }

	if (-not $env:LINER_CODE_INSTALL_DIR) {
		# Read without filling in names such as %USERPROFILE%, which have to stay as they are.
		$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
		$path = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
		if (($path -split ';') -notcontains $folder) {
			$key.SetValue('Path', (@($path.TrimEnd(';'), $folder) | Where-Object { $_ }) -join ';', 'ExpandString')
			# Setting any variable this way tells Windows that they changed.
			[Environment]::SetEnvironmentVariable('LINER_CODE_INSTALLED', $null, 'User')
		}
		$key.Close()
		if (($env:Path -split ';') -notcontains $folder) { $env:Path = "$env:Path;$folder" }
	}
	Write-Host 'Start it in your project with: liner-code'
	if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Write-Host 'Agents write commands for Bash. Install Git for Windows, which has it: https://git-scm.com/download/win' }
}

Install-LinerCode

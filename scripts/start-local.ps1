[CmdletBinding()]
param([switch]$SkipBuild, [switch]$TestDatabase, [ValidateRange(1024,65535)][int]$Port=8080)
. (Join-Path $PSScriptRoot 'local-common.ps1')
$runtime = Read-LocalRuntime
Start-LocalMysql
$statePath = Join-Path $LocalRoot "server-$Port.json"
# 端口冲突时只识别本项目记录的进程，不终止未知服务或覆盖正在运行的构建。
if (Test-LocalPort $Port) {
    if (Get-OwnedProcess $statePath) { Write-Host "Application already running: http://127.0.0.1:$Port/"; return }
    throw "Port $Port is occupied by another process. Nothing was stopped."
}
if (!$SkipBuild) { Invoke-LocalMaven @('verify') }
$jarPath = Join-Path $ProjectRoot 'backend/target/jianwei-server-0.3.0.jar'
if (!(Test-Path -LiteralPath $jarPath)) { throw 'Application JAR missing. Run without -SkipBuild.' }
$database = if ($TestDatabase) { $runtime.testDatabase } else { $runtime.database }
# 凭据通过子进程环境传递，不出现在命令行；启动后立即恢复父进程的原环境。
$names = @('JIANWEI_DB_URL','JIANWEI_DB_USERNAME','JIANWEI_DB_PASSWORD','JIANWEI_SERVER_PORT')
$previous = @{}
try {
    foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    $env:JIANWEI_DB_URL = "jdbc:mysql://127.0.0.1:$($runtime.mysqlPort)/${database}?useUnicode=true&characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true"
    $env:JIANWEI_DB_USERNAME = $runtime.username
    $env:JIANWEI_DB_PASSWORD = $runtime.password
    $env:JIANWEI_SERVER_PORT = "$Port"
    $running = Start-Process -FilePath (Join-Path $JavaHomePath 'bin/java.exe') -ArgumentList @('-jar', 'backend/target/jianwei-server-0.3.0.jar') `
        -WorkingDirectory $ProjectRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $LocalRoot "server-$Port.stdout.log") `
        -RedirectStandardError (Join-Path $LocalRoot "server-$Port.stderr.log")
    Start-Sleep -Milliseconds 300
    if ($running.HasExited) { throw "Java exited. Inspect .local/server-$Port.stdout.log locally." }
    Save-ProcessState $running $statePath
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
for ($attempt = 0; $attempt -lt 120; $attempt++) {
    # MySQL 已完成认证就绪检查；这里等待 Java 完成启动及数据库迁移。
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2
        if ($health.status -eq 'ok') { Write-Host "Application ready: http://127.0.0.1:$Port/ ($database)"; return }
    } catch { }
    if ($running.HasExited) { throw "Java exited. Inspect .local/server-$Port.stdout.log locally." }
    Start-Sleep -Milliseconds 500
}
throw "Application startup timed out. Inspect .local/server-$Port.stdout.log locally."

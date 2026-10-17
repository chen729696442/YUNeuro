[CmdletBinding()]
param([switch]$Apply, [switch]$TestDatabase)
. (Join-Path $PSScriptRoot 'local-common.ps1')
$runtime = Read-LocalRuntime
if (!(Test-LocalPort $runtime.mysqlPort)) { throw 'MySQL 未运行，请先正常启动本项目数据库。' }
# 必须先停止本项目的所有 Java 写入服务，避免校验期间业务数据变化。
foreach ($state in Get-ChildItem -LiteralPath $LocalRoot -Filter 'server-*.json') {
    if (Get-OwnedProcess $state.FullName) { throw '请先用 stop-local.ps1 停止所有 Java 服务，再运行本工具。' }
}
Invoke-LocalMaven @('-o', 'dependency:build-classpath', "-Dmdep.outputFile=$LocalRoot/backend-classpath.txt")
$database = if ($TestDatabase) { $runtime.testDatabase } else { $runtime.database }
$names = @('JIANWEI_DB_URL', 'JIANWEI_DB_USERNAME', 'JIANWEI_DB_PASSWORD')
$previous = @{}
Push-Location $ProjectRoot
try {
    foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    $env:JIANWEI_DB_URL = "jdbc:mysql://127.0.0.1:$($runtime.mysqlPort)/${database}?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true"
    $env:JIANWEI_DB_USERNAME = $runtime.username
    $env:JIANWEI_DB_PASSWORD = $runtime.password
    $javaArguments = @('-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-cp', (Get-Content -LiteralPath (Join-Path $LocalRoot 'backend-classpath.txt') -Raw).Trim(), 'backend/scripts/RepairCommentChecksum.java')
    if ($Apply) { $javaArguments += '--apply' }
    & (Join-Path $JavaHomePath 'bin/java.exe') @javaArguments
    if ($LASTEXITCODE -ne 0) { throw '迁移校验维护未完成，请检查本机输出；不要跳过 Flyway 验证。' }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    Pop-Location
}

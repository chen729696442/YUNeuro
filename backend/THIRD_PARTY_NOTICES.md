# 后端与本地工具依赖

项目自有代码沿用根目录 MIT 许可证。以下依赖保留各自许可，不能把仓库 MIT 声明当作所有第三方二进制的统一许可。当前 Git 只分发源码与构建配置；JAR、MySQL/JDK/Maven 安装包和缓存均被忽略。

| 组件 | 来源及许可入口 |
| --- | --- |
| Spring Boot / Spring Framework / Spring Security | [Spring 项目](https://github.com/spring-projects)，Apache-2.0；[Boot LICENSE](https://github.com/spring-projects/spring-boot/blob/main/LICENSE.txt) |
| Jackson | [Jackson LICENSE](https://github.com/FasterXML/jackson-databind/blob/3.x/LICENSE)，Apache-2.0 |
| Flyway Community | [Flyway](https://github.com/flyway/flyway)，具体版本许可见 Maven 包附带 LICENSE；不使用商业功能 |
| MySQL Connector/J 9.7.0 | [官方源码及许可证](https://github.com/mysql/mysql-connector-j/blob/9.7.0/LICENSE)，GPLv2 与 Universal FOSS Exception 1.0，详见原文；不将其重新标为 MIT |
| MySQL Community Server 8.4.11 | [官方下载](https://dev.mysql.com/downloads/mysql/8.4.html)，工具安装包的 LICENSE 为准，不随本仓库提交 |
| Eclipse Temurin JDK 21 | [Adoptium](https://adoptium.net/)，使用下载包附带的 LICENSE 与 legal/ 声明 |
| Apache Maven 3.9.16 | [Apache Maven](https://maven.apache.org/)，Apache-2.0 及安装包 NOTICE |

传递依赖由 `backend/pom.xml` 及 Spring Boot 4.1.1 的依赖管理解析。完整列表可在开发环境生成：

```sh
mvn -f backend/pom.xml dependency:tree
```

构建出的可执行 JAR 含依赖 JAR，各自的 META-INF/NOTICE、LICENSE 仍保留在内部。若未来发布二进制安装包，应按实际打包内容核对并随包保留所需版权、许可及来源说明；本文件不代替各许可证原文。

前端 Vue 与开发浏览器工具见[前端第三方声明](../prototype/THIRD_PARTY_NOTICES.md)。

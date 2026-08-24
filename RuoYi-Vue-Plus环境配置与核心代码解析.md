# RuoYi-Vue-Plus + Vben5 环境配置与核心代码解析报告

> 项目：RuoYi-Vue-Plus（后端 5.X 分支）+ ruoyi-plus-vben5（前端 Vben5）
> 生成日期：2026-08-20

---

## 目录

1. [项目架构总览](#1-项目架构总览)
2. [后端环境配置机制与原理](#2-后端环境配置机制与原理)
3. [前端环境配置机制与原理](#3-前端环境配置机制与原理)
4. [前后端联调核心链路](#4-前后端联调核心链路)
5. [核心代码注释解析](#5-核心代码注释解析)
6. [本项目实际部署配置清单](#6-本项目实际部署配置清单)
7. [环境切换操作指南](#7-环境切换操作指南)
8. [常见问题与排查](#8-常见问题与排查)

---

## 1. 项目架构总览

```
┌────────────────────────────────────────────────────────────────┐
│                       浏览器 (http://localhost:5666)             │
└───────────────────────────────┬────────────────────────────────┘
                                │ 静态资源 / 页面
┌───────────────────────────────▼────────────────────────────────┐
│ 前端 ruoyi-plus-vben5 (Vite dev server :5666)                   │
│  ├─ 页面路由 / 状态管理 / 权限控制                                │
│  ├─ 请求封装 (alova + axios) — 自动加 Token / RSA+AES 加密       │
│  └─ vite proxy: /api ──────▶ http://localhost:8080 (后端)       │
└───────────────────────────────┬────────────────────────────────┘
                                │ HTTP (JSON, 部分接口加密)
┌───────────────────────────────▼────────────────────────────────┐
│ 后端 RuoYi-Vue-Plus (Spring Boot :8080)                         │
│  ├─ AuthController 登录认证 (Sa-Token + JWT)                    │
│  ├─ CryptoFilter 接口加解密 (RSA + AES)                          │
│  ├─ 多租户 / 动态数据源 / 工作流 warm-flow                       │
│  └─ SnailJob 定时任务客户端 ──▶ SnailJob Server (:17888)        │
├─────────────────────────────────────────────────────────────────┤
│ MySQL (:3306, 库 ry-vue)         Redis (:6379, 密码 ruoyi123)   │
└─────────────────────────────────────────────────────────────────┘
```

| 组件 | 技术栈 | 端口 |
|------|--------|------|
| 前端 | Vben5 / Vue3 / Vite8 / Ant Design Vue / TypeScript | 5666 |
| 后端 | Spring Boot 3.5 / Sa-Token / MyBatis-Plus / JDK17 | 8080 |
| 定时任务 | SnailJob Server | 17888 |
| 缓存 | Redis 8.x | 6379 |
| 数据库 | MySQL 8.0（库名 `ry-vue`，59 张表） | 3306 |

---

## 2. 后端环境配置机制与原理

### 2.1 配置文件体系（Spring Boot Profile）

后端配置文件位于 `ruoyi-admin/src/main/resources/`：

| 文件 | 作用 | 内容特点 |
|------|------|----------|
| `application.yml` | 公共配置（所有环境共享） | 端口、Sa-Token、验证码、多租户、加密开关、springdoc 等 |
| `application-dev.yml` | 开发环境 | 数据源（本机 MySQL）、Redis、动态数据源、邮件/短信/三方登录占位 |
| `application-prod.yml` | 生产环境 | 生产数据源（需按需修改）、日志级别 |
| `banner.txt` | 启动横幅 | 无配置逻辑 |

**核心原理**：`application.yml` 中通过 `spring.profiles.active` 指定当前激活的 profile，Spring Boot 启动时会自动加载 `application-{profile}.yml` 作为覆盖配置：

```yaml
# application.yml 第 69-70 行
spring:
  profiles:
    # 关键点：@profiles.active@ 不是 Spring 语法，而是 Maven 占位符！
    # 它在 Maven 打包阶段被替换成 pom.xml 中 profile 定义的环境标识（如 dev/prod）
    active: @profiles.active@
```

### 2.2 Maven Profile + 占位符替换（多环境构建原理）

**这是后端多环境机制的核心**：环境切换发生在 **Maven 构建阶段**，而不是运行时。

`pom.xml` 中定义了 3 个 Maven Profile：

```xml
<!-- pom.xml 第 63-97 行（已注释） -->
<profiles>
    <!-- 本地环境 -->
    <profile>
        <id>local</id>
        <properties>
            <!-- 环境标识，需要与配置文件 application-{profile}.yml 的名称相对应 -->
            <profiles.active>local</profiles.active>
            <logging.level>info</logging.level>
            <monitor.username>ruoyi</monitor.username>
            <monitor.password>123456</monitor.password>
        </properties>
    </profile>

    <!-- 开发环境（默认激活） -->
    <profile>
        <id>dev</id>
        <properties>
            <profiles.active>dev</profiles.active>
            <logging.level>info</logging.level>
            <monitor.username>ruoyi</monitor.username>
            <monitor.password>123456</monitor.password>
        </properties>
        <activation>
            <!-- activeByDefault=true 表示不指定 -P 时默认使用 dev -->
            <activeByDefault>true</activeByDefault>
        </activation>
    </profile>

    <!-- 生产环境 -->
    <profile>
        <id>prod</id>
        <properties>
            <profiles.active>prod</profiles.active>
            <!-- 生产环境日志级别降为 warn，减少日志量 -->
            <logging.level>warn</logging.level>
            <monitor.username>ruoyi</monitor.username>
            <monitor.password>123456</monitor.password>
        </properties>
    </profile>
</profiles>
```

**占位符如何被替换**（`pom.xml` 第 453-468 行）：

```xml
<resources>
    <resource>
        <directory>src/main/resources</directory>
        <!-- 普通资源：关闭过滤（保持原样复制，如 ip2region_v4.xdb 二进制文件） -->
        <filtering>false</filtering>
    </resource>
    <resource>
        <directory>src/main/resources</directory>
        <includes>
            <include>application*</include>   <!-- 只对 application 系列文件过滤 -->
            <include>bootstrap*</include>
            <include>banner*</include>
        </includes>
        <!-- 启用过滤：application*.yml 中的 @xxx@ 占位符会被替换为
             Maven profile properties 中的实际值 -->
        <filtering>true</filtering>
    </resource>
</resources>
```

**完整构建流程**：

```
mvn package -P dev
   │
   ├─ 激活 dev profile → <profiles.active> = dev
   ├─ 资源过滤阶段：application.yml 中的 @profiles.active@ → dev
   ├─ 过滤后：spring.profiles.active = dev
   └─ 打包进 jar → 运行时 Spring Boot 加载 application-dev.yml
```

> 注意：**dev 是默认 profile**（`activeByDefault=true`），直接 `mvn package` 也会走 dev。

### 2.3 各环境差异对比

| 配置项 | local | dev（默认） | prod |
|--------|-------|-------------|------|
| 配置文件 | application-local.yml（未提供则只加载公共配置） | application-dev.yml | application-prod.yml |
| 日志级别 | info | info | warn |
| 数据库 | 无独立配置 | 本机 MySQL `ry-vue` | 生产 MySQL |
| Redis | 无独立配置 | 本机 6379 | 生产 Redis |
| 用途 | 极简本地调试 | 日常开发 | 生产部署 |

### 2.4 配置优先级

Spring Boot 配置优先级（从高到低）：命令行参数 > Java 系统属性 > 环境变量 > **application-{profile}.yml** > application.yml > jar 包外配置文件 > jar 包内配置文件。

实际应用：即使打包为 dev，也可用 `java -jar app.jar --spring.profiles.active=prod` 或 `--server.port=9090` 覆盖打包时的值。

---

## 3. 前端环境配置机制与原理

### 3.1 .env 文件体系（Vite 环境变量）

前端配置文件位于 `apps/web-antd/`：

| 文件 | 加载时机 | 作用 |
|------|----------|------|
| `.env` | 所有环境 | 应用标题、命名空间、store 加密密钥 |
| `.env.development` | `pnpm dev`（mode=development） | 端口、API 路径、RSA 密钥、客户端 ID、SSE 开关 |
| `.env.production` | `pnpm build`（mode=production） | 压缩、PWA、路由模式、生产 API 路径 |
| `.env.test` | 测试构建 | 测试环境配置 |

**核心原理**：Vite 启动/构建时通过 `--mode` 指定环境，自动加载对应 `.env.{mode}` 文件，并将以 `VITE_` 前缀开头的变量注入到 `import.meta.env` 中。只有 `VITE_` 前缀的变量会被暴露给前端代码（防止泄露敏感信息）。

`apps/web-antd/.env.development`（开发环境，已注释）：

```ini
# 端口号 —— 本地开发访问地址 http://localhost:5666
VITE_PORT=5666

VITE_BASE=/

# 后台请求路径 —— 具体在 vite.config.ts 中配置代理
VITE_GLOB_API_URL=/api

# 全局接口加密开关（需与后端 api-decrypt.enabled 对应）
VITE_GLOB_ENABLE_ENCRYPT=true

# RSA 公钥：请求体加密使用（前端加密 → 后端解密，一对密钥）
VITE_GLOB_RSA_PUBLIC_KEY=MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAKoR8mX0...

# RSA 私钥：响应体解密使用（后端加密 → 前端解密，另一对密钥）
VITE_GLOB_RSA_PRIVATE_KEY=MIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6...

# 客户端 ID —— 对应后端 sys_client 表，多端登录鉴权依据
VITE_GLOB_APP_CLIENT_ID=e5cd7e4891bf95d1d19206ce24a7b32e

# 消息推送方式：SSE 开启 / WebSocket 关闭
VITE_GLOB_SSE_ENABLE=true
VITE_GLOB_WEBSOCKET_ENABLE=false
```

### 3.2 VITE_ 变量注入原理（useAppConfig）

前端通过 `@vben/hooks` 的 `useAppConfig` 统一读取配置，**开发环境从 `import.meta.env` 读取，生产环境从注入的全局变量 `window._VBEN_ADMIN_PRO_APP_CONF_` 读取**（由 vite-inject-app-config 插件在构建时注入，支持部署后不改代码动态改配置）：

```ts
// packages/effects/hooks/src/use-app-config.ts（已注释）
export function useAppConfig(
  env: Record<string, any>,
  isProduction: boolean,
): ApplicationConfig {
  // 生产环境直接读取 window 上的注入配置（由构建插件写入）
  // 这样部署时无需重新构建，修改页面注入的 JSON 即可切换后端地址
  const config = isProduction
    ? window._VBEN_ADMIN_PRO_APP_CONF_
    : (env as VbenAdminProAppConfigRaw); // 开发环境从 import.meta.env 读取

  return {
    apiURL: VITE_GLOB_API_URL,                    // 后端 API 路径前缀
    clientId: VITE_GLOB_APP_CLIENT_ID,            // 客户端 ID
    enableEncrypt: VITE_GLOB_ENABLE_ENCRYPT === 'true', // 是否启用接口加密
    rsaPublicKey: VITE_GLOB_RSA_PUBLIC_KEY,       // 请求加密公钥
    rsaPrivateKey: VITE_GLOB_RSA_PRIVATE_KEY,     // 响应解密私钥
    sseEnable: VITE_GLOB_SSE_ENABLE === 'true',   // SSE 消息推送
    websocketEnable: VITE_GLOB_WEBSOCKET_ENABLE === 'true',
  };
}
```

### 3.3 开发代理配置（vite.config.ts）

开发环境下浏览器访问 `/api/xxx`，由 Vite 开发服务器代理转发到后端（**解决跨域 + 隐藏后端地址**）：

```ts
// apps/web-antd/vite.config.ts（已注释）
export default defineConfig(async () => {
  return {
    application: {},
    vite: {
      server: {
        proxy: {
          // 凡是以 /api 开头的请求都走代理
          '/api': {
            changeOrigin: true,   // 修改请求头 Host 为目标地址，避免后端校验来源失败
            // 关键点：把 /api 前缀剥掉再转发
            // 即前端请求 /api/auth/login → 后端收到 /auth/login
            rewrite: (path) => path.replace(/^\/api/, ''),
            // 代理目标：本地后端地址（开发环境）
            target: 'http://localhost:8080',
            ws: true,             // 支持 WebSocket 升级
          },
        },
      },
    },
  };
});
```

### 3.4 前端各环境差异对比

| 配置项 | development | production |
|--------|-------------|------------|
| 启动命令 | `pnpm dev:antd` | `pnpm build:antd` |
| API 路径 | `/api`（Vite 代理到 8080） | `/prod-api`（需 nginx 反代到后端） |
| 端口 | 5666 | 无（静态文件部署） |
| 压缩 | 无 | gzip |
| 路由模式 | history | history |
| 配置来源 | `import.meta.env` | `window._VBEN_ADMIN_PRO_APP_CONF_` |

---

## 4. 前后端联调核心链路

```
前端请求 → alova/axios 封装 → [可选的 RSA+AES 加密] → /api 代理 → 后端
                                                                  │
后端响应 ← CryptoFilter 解密/校验 ← Spring MVC ← CryptoFilter 加密 ←┘
```

### 4.1 请求路径对照

| 前端调用 | 代理后（后端实际路径） | 说明 |
|----------|----------------------|------|
| `POST /api/auth/login` | `POST /auth/login` | 登录（加密请求） |
| `GET /api/auth/code` | `GET /auth/code` | 验证码 |
| `GET /api/auth/tenant/list` | `GET /auth/tenant/list` | 租户列表 |
| `GET /api/system/user/list` | `GET /system/user/list` | 用户管理（Token 鉴权） |

### 4.2 接口加密机制（RSA + AES 混合加密）

**为什么用混合加密**：RSA 非对称加密安全但慢，AES 对称加密快但密钥需协商。方案：**AES 加密业务数据 + RSA 加密 AES 密钥**（即"混合加密"，兼顾安全与性能）。

**后端配置**（`application.yml` 第 170-180 行）：

```yaml
# 全局接口加密开关
api-decrypt:
  # 是否开启全局接口加密（本项目为 true）
  enabled: true
  # 加密标头标识：请求头 encrypt-key 携带 RSA 加密后的 AES 密钥
  headerFlag: encrypt-key
  # 响应加密公钥（后端用它对响应体加密）
  publicKey: MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAJnNwrj4...
  # 请求解密私钥（后端用它解密请求头中的 AES 密钥）
  privateKey: MIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6...
```

**后端核心过滤器**（`ruoyi-common-encrypt` 模块，完整注释）：

```java
// ruoyi-common/ruoyi-common-encrypt/.../filter/CryptoFilter.java（已注释）
public class CryptoFilter implements Filter {

    @Override
    public void doFilter(ServletRequest request, ServletResponse response,
                         FilterChain chain) throws IOException, ServletException {
        HttpServletRequest servletRequest = (HttpServletRequest) request;
        HttpServletResponse servletResponse = (HttpServletResponse) response;

        // 1. 根据当前请求 URL 找到对应的 Controller 方法，获取 @ApiEncrypt 注解
        ApiEncrypt apiEncrypt = this.getApiEncryptAnnotation(servletRequest);
        // 是否需要对响应加密（注解中 response() 默认 true）
        boolean responseFlag = apiEncrypt != null && apiEncrypt.response();

        // 2. 只处理 POST/PUT 请求（GET 无请求体，无需解密）
        if (HttpMethod.PUT.matches(servletRequest.getMethod())
            || HttpMethod.POST.matches(servletRequest.getMethod())) {
            // 3. 检查请求头是否携带加密标头 encrypt-key
            String headerValue = servletRequest.getHeader(properties.getHeaderFlag());
            if (StringUtils.isNotBlank(headerValue)) {
                // 4. 有标头 → 包装请求体为解密包装器：
                //    用私钥解密 header 中的 AES 密钥 → 用 AES 密钥解密请求体
                requestWrapper = new DecryptRequestBodyWrapper(
                    servletRequest, properties.getPrivateKey(), properties.getHeaderFlag());
            } else {
                // 5. 无标头但接口标注了 @ApiEncrypt → 拒绝访问
                //    （这就是调试时明文请求登录接口返回 403"没有访问权限"的原因）
                if (ObjectUtil.isNotNull(apiEncrypt)) {
                    // 抛出 403 异常，由全局异常处理器转为统一响应
                    exceptionResolver.resolveException(
                        servletRequest, servletResponse, null,
                        new ServiceException("没有访问权限，请联系管理员授权", HttpStatus.FORBIDDEN));
                    return; // 终止过滤链，不进入 Controller
                }
                // 无注解且无标头 → 正常放行（普通接口不加密）
            }
        }

        // 6. 需要响应加密时，包装响应体（先暂存明文，最后统一加密写出）
        if (responseFlag) {
            responseBodyWrapper = new EncryptResponseBodyWrapper(servletResponse);
            responseWrapper = responseBodyWrapper;
        }

        // 7. 放行（把包装后的请求/响应对象传给后续过滤器和 Controller）
        chain.doFilter(
            ObjectUtil.defaultIfNull(requestWrapper, request),
            ObjectUtil.defaultIfNull(responseWrapper, response));

        // 8. 响应返回后，若需要加密：用公钥加密 AES 密钥放入响应头，
        //    用 AES 密钥加密响应体，再写出
        if (responseFlag) {
            servletResponse.reset();
            String encryptContent = responseBodyWrapper.getEncryptContent(
                servletResponse, properties.getPublicKey(), properties.getHeaderFlag());
            servletResponse.getWriter().write(encryptContent);
        }
    }

    /**
     * 从 HandlerMapping 中解析当前请求对应的 Controller 方法，
     * 读取其上的 @ApiEncrypt 注解（方法级）。
     */
    private ApiEncrypt getApiEncryptAnnotation(HttpServletRequest servletRequest) {
        RequestMappingHandlerMapping handlerMapping =
            SpringUtils.getBean("requestMappingHandlerMapping", RequestMappingHandlerMapping.class);
        try {
            HandlerExecutionChain mappingHandler = handlerMapping.getHandler(servletRequest);
            if (ObjectUtil.isNotNull(mappingHandler)) {
                Object handler = mappingHandler.getHandler();
                if (handler instanceof HandlerMethod handlerMethod) {
                    return handlerMethod.getMethodAnnotation(ApiEncrypt.class);
                }
            }
        } catch (Exception e) {
            return null; // 解析不到注解时视为未加密接口，直接放行
        }
        return null;
    }
}
```

**前端加密封装**（`apps/web-antd/src/utils/http/index.ts`，已注释）：

```ts
// 1. 初始化加密器：RSA 非对称（来自 .env 的公私钥）+ AES 对称（随机密钥）
const asymmetricEncryption = new RsaEncryption({
  publicKey: rsaPublicKey,   // 请求加密用公钥（与后端私钥配对）
  privateKey: rsaPrivateKey, // 响应解密用私钥（与后端公钥配对）
});
const symmetricEncryption = new AesEncryption();

// 2. 请求拦截：对标记 encrypt: true 的 POST/PUT 请求自动加密
beforeRequest: (request) => {
  const { encrypt } = request.config;
  // 全局开关 && 该请求标记加密 && POST/PUT
  if (enableEncrypt && encrypt && ['POST', 'PUT'].includes(request.type)) {
    // ① 生成随机 32 位字符串作为 AES 密钥
    const key = randomStr(32);
    const keyWithBase64 = encodeBase64(key);
    // ② 用 RSA 公钥加密 AES 密钥，放入请求头 encrypt-key
    config.headers['encrypt-key'] = asymmetricEncryption.encrypt(keyWithBase64);
    // ③ 用 AES 密钥加密请求体（JSON 字符串）
    request.data = symmetricEncryption.encrypt(JSON.stringify(request.data), key);
    config.headers['Content-Type'] = 'application/json';
  }
},

// 3. 响应拦截：检测响应头 encrypt-key，反向解密响应体
onSuccess: async (response) => {
  const encryptKey = response.headers['encrypt-key'];
  if (encryptKey) {
    // ① RSA 私钥解密响应头 → 得到 AES 密钥
    const base64Str = asymmetricEncryption.decrypt(encryptKey);
    const secret = decodeBase64(base64Str);
    // ② AES 密钥解密响应体 → 还原 JSON 对象
    response.data = JSON.parse(symmetricEncryption.decrypt(response.data, secret));
  }
  // ...后续业务码判断（code===200 成功 / 401 登出 / 其他抛异常）
},
```

> **明文请求验证码接口可以、登录接口不行**：`/auth/code` 未标 `@ApiEncrypt`（明文），`/auth/login` 标了（必须加密）。调试时可临时把 `api-decrypt.enabled` 改为 `false`。

### 4.3 客户端 ID 与多端授权

- 前端所有请求头携带 `ClientID: e5cd7e4891bf95d1d19206ce24a7b32e`
- 后端 `sys_client` 表存储该记录，登录时校验：`clientId + grantType` 组合必须匹配（支持多端：PC 密码登录、小程序、APP 短信登录等）
- 各端可配置独立的 Token 有效期（`sys_client.timeout`）

---

## 5. 核心代码注释解析

### 5.1 后端登录入口 AuthController

```java
// ruoyi-admin/.../web/controller/AuthController.java（已注释）
@ApiEncrypt                       // ★ 标注该接口需要加密请求体（前端必须加密）
@PostMapping("/login")
public R<LoginVo> login(@RequestBody String body) {   // body 为加密后的原始字符串
    LoginBody loginBody = JsonUtils.parseObject(body, LoginBody.class);
    ValidatorUtils.validate(loginBody);               // 参数校验（租户/账号/密码非空）

    String clientId = loginBody.getClientId();        // 客户端 ID（多端识别）
    String grantType = loginBody.getGrantType();      // 授权类型：captcha/sms/email/social

    // 1. 根据 clientId 查 sys_client 表
    SysClientVo client = clientService.queryByClientId(clientId);
    // 2. 客户端不存在 或 该客户端未启用此 grantType → 拒绝
    if (ObjectUtil.isNull(client) || !StringUtils.contains(client.getGrantType(), grantType)) {
        return R.fail(MessageUtils.message("auth.grant.type.error"));
    } else if (!SystemConstants.NORMAL.equals(client.getStatus())) {
        return R.fail(MessageUtils.message("auth.grant.type.blocked"));
    }

    // 3. 校验租户（租户表存在且未停用）
    loginService.checkTenant(loginBody.getTenantId());

    // 4. 策略模式分发：根据 grantType 找到对应的 IAuthStrategy 实现
    //    password → PasswordAuthStrategy / sms → SmsAuthStrategy / email → EmailAuthStrategy
    LoginVo loginVo = IAuthStrategy.login(body, client, grantType);

    // 5. 登录成功 5 秒后通过 SSE 推送欢迎消息给该用户
    Long userId = LoginHelper.getUserId();
    scheduledExecutorService.schedule(() -> {
        SseMessageDto dto = new SseMessageDto();
        dto.setMessage(DateUtils.getTodayHour(new Date()) + "好，欢迎登录 RuoYi-Vue-Plus 后台管理系统");
        dto.setUserIds(List.of(userId));
        SseMessageUtils.publishMessage(dto);
    }, 5, TimeUnit.SECONDS);

    return R.ok(loginVo);   // 返回 { access_token, expire_in, client_id }
}
```

### 5.2 密码认证策略 PasswordAuthStrategy（登录核心流程）

```java
// ruoyi-admin/.../web/service/impl/PasswordAuthStrategy.java（已注释）
@Service("password" + IAuthStrategy.BASE_NAME)   // Bean 名为 "passwordAuthStrategy"
public class PasswordAuthStrategy implements IAuthStrategy {

    @Override
    public LoginVo login(String body, SysClientVo client) {
        PasswordLoginBody loginBody = JsonUtils.parseObject(body, PasswordLoginBody.class);
        String tenantId = loginBody.getTenantId();
        String username = loginBody.getUsername();
        String password = loginBody.getPassword();
        String code = loginBody.getCode();       // 验证码答案
        String uuid = loginBody.getUuid();       // 验证码 UUID（Redis key 的一部分）

        // 1. 验证码开关开启时校验验证码
        boolean captchaEnabled = captchaProperties.getEnable();
        if (captchaEnabled) {
            validateCaptcha(tenantId, username, code, uuid);
        }

        // 2. 在租户上下文内执行查询（多租户数据隔离）
        LoginUser loginUser = TenantHelper.dynamic(tenantId, () -> {
            SysUserVo user = loadUserByUsername(username);   // 按用户名查用户，不存在/停用则抛异常
            // 3. 密码校验（BCrypt 哈希比对）+ 登录失败次数记录（5 次锁定 10 分钟）
            loginService.checkLogin(LoginType.PASSWORD, tenantId, username,
                () -> !BCrypt.checkpw(password, user.getPassword()));
            // 4. 构建登录用户对象（封装用户信息、权限、角色）
            return loginService.buildLoginUser(user);
        });

        // 5. 客户端维度配置（token 有效期等来自 sys_client 表）
        loginUser.setClientKey(client.getClientKey());
        loginUser.setDeviceType(client.getDeviceType());
        SaLoginParameter model = new SaLoginParameter();
        model.setDeviceType(client.getDeviceType());
        model.setTimeout(client.getTimeout());           // token 有效期（秒）
        model.setActiveTimeout(client.getActiveTimeout()); // 无操作过期时间
        model.setExtra(LoginHelper.CLIENT_KEY, client.getClientId());

        // 6. Sa-Token 登录：生成 JWT Token 并存入 Redis
        LoginHelper.login(loginUser, model);

        // 7. 组装返回
        LoginVo loginVo = new LoginVo();
        loginVo.setAccessToken(StpUtil.getTokenValue());
        loginVo.setExpireIn(StpUtil.getTokenTimeout());
        loginVo.setClientId(client.getClientId());
        return loginVo;
    }

    /**
     * 验证码校验：Redis 中 key 为 global:captcha_codes:{uuid}
     * 获取后立即删除（一次性使用，防重放）
     */
    private void validateCaptcha(String tenantId, String username, String code, String uuid) {
        String verifyKey = GlobalConstants.CAPTCHA_CODE_KEY + StringUtils.blankToDefault(uuid, "");
        String captcha = RedisUtils.getCacheObject(verifyKey);
        RedisUtils.deleteObject(verifyKey);          // ★ 无论对错都删除（一次性）
        if (captcha == null) {
            loginService.recordLogininfor(tenantId, username, Constants.LOGIN_FAIL,
                MessageUtils.message("user.jcaptcha.expire"));
            throw new CaptchaExpireException();      // 验证码已过期
        }
        if (!StringUtils.equalsIgnoreCase(code, captcha)) {
            loginService.recordLogininfor(tenantId, username, Constants.LOGIN_FAIL,
                MessageUtils.message("user.jcaptcha.error"));
            throw new CaptchaException();            // 验证码错误
        }
    }
}
```

**验证码生成机制**（`CaptchaController`）：`GET /auth/code` 生成 math 类型算式图片（如 `1+1=?`），答案存入 Redis `global:captcha_codes:{uuid}`，图片以 base64 返回前端。前端每次刷新页面获取新 uuid 与新图片。

### 5.3 前端登录 API

```ts
// apps/web-antd/src/api/core/auth.ts（已注释）
export async function loginApi(data: AuthApi.LoginParams) {
  return alovaInstance.post<AuthApi.LoginResult>(
    '/auth/login',                       // 经代理 → 后端 POST /auth/login
    { ...data, clientId },               // 自动注入客户端 ID
    {
      encrypt: true,                     // ★ 标记该请求需要加密（触发 RSA+AES 流程）
    },
  );
}

// 登录参数结构（对应后端 PasswordLoginBody）
export interface SimpleLoginParams extends BaseLoginParams {
  code?: string;        // 验证码答案
  uuid?: string;        // 验证码 UUID
  username: string;     // 账号
  password: string;     // 密码
}
```

### 5.4 前端 Token 传递与响应处理

```ts
// apps/web-antd/src/utils/http/index.ts（已注释，Token 与统一响应处理）
beforeRequest: (request) => {
  // 1. 自动附加登录 Token（Sa-Token 使用 Bearer 风格）
  const token = useAccessStore().accessToken;
  if (request.config.withToken && token) {
    request.config.headers.Authorization = `Bearer ${token}`;
  }
  // 2. 全局附加客户端 ID（多端鉴权）
  request.config.headers.ClientID = clientId;
  // 3. 语言头（与后端 i18n 对应，zh_CN 格式）
  request.config.headers['Accept-Language'] = language;
}

// 响应处理核心逻辑
onSuccess: async (response) => {
  // ...（加密响应先解密，见 4.2）
  const { code, data, msg } = response.data;
  if (code === 200) return data;          // 业务成功：直接返回 data
  if (code === 401) { handleUnauthorizedLogout(); }  // 登录超时：清空状态跳登录页
  // 其他业务错误：弹出错误提示并抛出业务异常
  showAntdMessage({ message: msg, type: 'error' });
  throw new BusinessException(code, msg);
}
```

---

## 6. 本项目实际部署配置清单

### 6.1 环境组件

| 组件 | 位置 | 说明 |
|------|------|------|
| JDK | 系统已装 | Java 17.0.18 |
| Maven | `C:\tools\apache-maven-3.9.9` | 环境变量 `MAVEN_HOME` 已配置 |
| Redis | `C:\tools\redis\Redis-8.10.1-Windows-x64-msys2` | 6379 端口，密码 `ruoyi123` |
| MySQL | Windows 服务 `MySQL80` | 密码 `090909`，库 `ry-vue` |
| 前端依赖 | `ruoyi-plus-vben5/node_modules` | pnpm 11.x 安装 |

### 6.2 已修改的配置（相对官方默认）

| 文件 | 修改点 | 原值 → 新值 |
|------|--------|-------------|
| `ruoyi-admin/.../application-dev.yml` | 数据库密码 | root → 090909 |
| `ruoyi-extend/ruoyi-snailjob-server/.../application-dev.yml` | 数据库密码 | root → 090909 |

### 6.3 一键启动（start.bat）

```
start.bat 位于项目根目录：
  1/5 MySQL 服务检测/启动
  2/5 Redis 检测/启动（--requirepass ruoyi123）
  3/5 后端 jar（8080）启动
  4/5 SnailJob Server（17888）启动
  5/5 前端 pnpm dev:antd（5666）启动
  全部就绪 → 自动打开 http://localhost:5666/analytics
```

---

## 7. 环境切换操作指南

### 7.1 后端切换环境

```powershell
# 开发环境（默认，可不写 -P dev）
mvn clean package -DskipTests -P dev

# 生产环境（打包前先修改 application-prod.yml 的数据库/Redis 配置）
mvn clean package -DskipTests -P prod

# 本地极简环境
mvn clean package -DskipTests -P local

# 运行时临时覆盖（不重新打包）
java -jar ruoyi-admin.jar --spring.profiles.active=prod --server.port=9090
```

### 7.2 前端切换环境

```powershell
# 开发环境
pnpm dev:antd

# 生产构建（产物在 apps/web-antd/dist，部署时 nginx 将 /prod-api 反代到后端）
pnpm build:antd

# 测试环境构建
pnpm build:antd:test
```

### 7.3 生产部署要点（nginx 示例）

```nginx
server {
    listen 80;
    # 前端静态资源
    location / {
        root  /opt/vben5/dist;
        try_files $uri $uri/ /index.html;   # history 路由回退
    }
    # API 反向代理：/prod-api 前缀剥掉后转发到后端
    location /prod-api/ {
        proxy_pass http://127.0.0.1:8080/;  # 注意结尾 / 会去掉 /prod-api 前缀
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

---

## 8. 常见问题与排查

| 现象 | 原因 | 解决办法 |
|------|------|----------|
| 登录接口返回 403"没有访问权限" | 请求未加密（缺少 `encrypt-key` 头），接口标了 `@ApiEncrypt` | 用前端正常登录；或临时关闭 `api-decrypt.enabled` |
| 登录提示验证码错误/已过期 | 验证码一次性使用，UUID 与答案不匹配 | 刷新验证码重新获取；检查前端是否每次刷新重新拉取 |
| 后端日志 SnailJob 连接失败刷屏 | SnailJob Server 未启动（17888 端口不通） | 启动 `ruoyi-snailjob-server.jar`（start.bat 已处理） |
| 前端页面接口 404 | Vite 代理未生效或后端端口变化 | 检查 `vite.config.ts` 的 proxy target 与后端 `server.port` |
| 登录成功但菜单空白 | 租户/角色权限未配置 | 检查 `sys_user` 的角色与菜单授权 |
| 修改 .env 不生效 | Vite 需要重启 | 修改环境变量后重启 `pnpm dev:antd` |
| 修改 application.yml 不生效 | Maven 占位符在打包时已固定 | 重新 `mvn package` 或运行时用 `--spring.profiles.active` 覆盖 |

---

*本报告基于本项目实际代码与配置编写，代码摘录均已简化并添加注释，完整代码请查阅对应源文件。*

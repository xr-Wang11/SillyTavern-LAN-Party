# SillyTavern LAN Party

语言切换：[English](README.md) | 简体中文

SillyTavern LAN Party 是一个本地局域网/虚拟局域网多人共游插件。它可以让多名玩家通过浏览器加入同一个主机 SillyTavern 聊天会话。

只有主机需要运行 SillyTavern 并连接 AI API。其他玩家只需要打开主机提供的网址，用房间码加入即可。

## 和 STMP 的区别

[STMP / SillyTavern MultiPlayer](https://github.com/RossAscends/STMP) 是一个面向多人聊天的独立前端/项目。

SillyTavern LAN Party 的定位不同：

- 它直接运行在现有 SillyTavern 安装里。
- 它保留原本的 SillyTavern 聊天界面、角色卡、预设、世界书和生成流程。
- 它采用主机/客户端房间模式，由主机统一触发 AI 生成。
- 客户端不需要 API key，也不需要安装或启动 SillyTavern。
- 它更适合局域网/VPN 共游、跑团、多人共享一个主机会话。

简单说：STMP 更像独立多人前端；SillyTavern LAN Party 是轻量本地插件，用来共享一个普通 SillyTavern 主机会话。

## 安装方法

把本仓库内容复制到 SillyTavern 根目录，并保持目录结构：

```text
SillyTavern/
  plugins/
    lan-party/
      index.js
      package.json
  public/
    scripts/
      extensions/
        lan-party/
          index.js
          manifest.json
          style.css
```

然后修改 `config.yaml`：

```yaml
enableServerPlugins: true
```

如果其他设备需要通过局域网/VPN 访问主机，还需要启用：

```yaml
listen: true
```

非本机设备还需要把 IP 或局域网/VPN 网段加入 `whitelist`，然后重启 SillyTavern：

```yaml
whitelist:
  - ::1
  - 127.0.0.1
  - 192.168.1.0/24
```

重启后打开 SillyTavern 页面，看到 `LAN` 按钮即表示插件已加载。

## 使用前要求

- 主机需要运行 SillyTavern。
- `config.yaml` 中需要启用：

```yaml
enableServerPlugins: true
```

- 如果其他设备需要访问主机，还需要启用：

```yaml
listen: true
```

- 非本机设备需要被加入 SillyTavern 的 `whitelist`--**即第一次启动不会成功，需要添加客户端ip进入白名单重新构建网页**。
- 客户端不需要 API key，也不需要自己启动 SillyTavern。

## 基本使用方法

1. 主机打开 SillyTavern，并进入想要共享的聊天。
2. 点击 `LAN` 按钮，打开 LAN Party 插件界面。
3. 第一行姓名栏需要在创建或加入房间前填写。创建/加入后再改，不会影响当前房间身份。
4. 主机在 `Max` 中填写本房间最大人数。
   - `Max` 只在点击 `Create Room` 创建房间时生效。
   - 房间创建后，人数上限会锁定，不能中途修改。
5. 主机点击 `Create Room` 创建房间。
6. 主机把生成的房间代码发给其他玩家。
7. 客户端打开主机网址，点击 `LAN`，填写姓名和房间代码，然后点击 `Join`。
8. 客户端退出时，最好点击 `Leave` 按钮，释放房间席位。
9. 玩家发言完毕后，由主机点击 `Generate AI`，让 SillyTavern 生成 AI/KP 回复。

## 按钮说明

- `Create Room`：主机创建房间，并绑定当前聊天。
- `Join`：客户端输入房间码加入房间。
- `Generate AI`：主机专用，用于触发 AI 回复。客户端不能调用 API。
- `Resync`：重新同步当前聊天快照。断线、显示不同步时使用。
- `Leave`：退出当前房间，并释放席位。

## 重要说明

- 进入 LAN Party 房间后，普通发送按钮只发送玩家消息。
- AI 生成由主机统一触发，避免多人同时生成导致上下文混乱。
- 玩家消息会自动带上姓名前缀，例如：

```text
[A]i want to eat something
[B]i want to listen to music
```

- 同步本身不消耗 AI token。
- 只有主机点击 `Generate AI` 时，才会调用 AI API 并消耗 token。
- 房间状态保存在主机内存中。重启 SillyTavern 后，旧房间会消失，需要重新创建。

## 常见问题

### 提示 `room_full`

说明当前房间人数已经达到创建时填写的 `Max` 上限。

解决方式：

- 不再使用的客户端点击 `Leave`。
- 或者主机重新创建一个更大 `Max` 的房间。

### 页面提示 `Forbidden`

说明客户端已经连到主机，但被 SillyTavern 白名单拦截。

解决方式：

1. 查看 Forbidden 页面中显示的客户端 IP。
2. 把该 IP 加入主机 `config.yaml` 的 `whitelist`。
3. 重启 SillyTavern。

示例：

```yaml
whitelist:
  - ::1
  - 127.0.0.1
```

### 客户端打不开主机页面

检查：

- 主机 SillyTavern 是否正在运行。
- 主机防火墙是否放行 `8000` 端口。
- 客户端是否使用了正确的主机局域网/VPN IP。
- 当前网络是否允许设备之间互相访问。

## 客户端是否需要 API/安装sillytavern？

不需要。

客户端只是通过浏览器加入主机页面。AI API、角色卡、世界书、聊天记录和生成请求都由主机 SillyTavern 负责。

# SillyTavern LAN Party

SillyTavern LAN Party is a local co-op plugin for sharing one host SillyTavern chat session with multiple players on the same LAN or VPN.

Only the host runs SillyTavern and connects to the AI API. Other players open the host's SillyTavern URL in a browser, join with a room code, and send player messages through the shared room.

## Requirements

- The host must run SillyTavern.
- `enableServerPlugins: true` must be enabled in `config.yaml`.
- `listen: true` must be enabled if other devices need to connect.
- Non-local devices must be allowed by SillyTavern's `whitelist`.
- Clients do not need API keys or their own SillyTavern instance.

## Basic Usage

1. Open SillyTavern on the host and enter the chat you want to share.
2. Click the `LAN` button to open the LAN Party panel.
3. Set the name field before creating or joining a room. Name changes only affect future create/join actions.
4. On the host, set `Max` to the maximum number of players for this room.
   - `Max` is only used when creating the room.
   - After the room is created, the room size is locked.
5. Click `Create Room` on the host.
6. Send the generated room code to the other players.
7. Each client opens the host URL, clicks `LAN`, enters their name and the room code, then clicks `Join`.
8. Players should click `Leave` before closing the page or switching rooms, especially when testing with several browsers or phones.
9. After players finish sending their messages, the host clicks `Generate AI` to let SillyTavern generate the AI/KP response.

## Buttons

- `Create Room`: Creates a shared room from the host's current chat.
- `Join`: Joins an existing room with a room code.
- `Generate AI`: Host-only AI generation. Clients cannot call the API.
- `Resync`: Pushes the current chat snapshot again if a client falls out of sync.
- `Leave`: Leaves the current room and frees the client slot.

## Notes

- Normal send sends player messages only while inside a LAN Party room.
- AI generation is intentionally host-controlled to prevent duplicate API calls and conflicting context.
- Player messages are prefixed with the player name, for example `[Alice] I inspect the toy box.`
- Sync traffic uses the LAN/VPN connection and does not consume AI tokens.
- AI tokens are only consumed when the host clicks `Generate AI`.
- Room state is stored in host memory. Restarting SillyTavern clears existing rooms.

## Troubleshooting

### `room_full`

The room has reached the `Max` value selected when it was created. Ask unused clients to click `Leave`, or create a new room with a larger `Max` value.

### `Forbidden`

The client can reach the host, but SillyTavern blocked the client IP. Add the blocked IP shown on the error page to `config.yaml` under `whitelist`, then restart SillyTavern.

### Client Cannot Open the Page

Check that:

- The host is running SillyTavern.
- The host firewall allows port `8000`.
- The client is using the host's LAN or VPN IP.
- Both devices are on a network that permits peer-to-peer access.

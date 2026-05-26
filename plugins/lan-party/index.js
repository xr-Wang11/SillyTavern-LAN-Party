const DEFAULT_MAX_PLAYERS = 2;
const MIN_PLAYERS = 2;
const MAX_PLAYERS_LIMIT = 12;
const ROOM_TTL_MS = 1000 * 60 * 60 * 12;

/** @type {Map<string, LanPartyRoom>} */
const rooms = new Map();

export const info = {
    id: 'lan-party',
    name: 'LAN Party',
    description: 'Two-player LAN chat rooms for shared SillyTavern sessions.',
};

/**
 * @param {import('express').Router} router
 */
export async function init(router) {
    router.post('/room/create', (request, response) => {
        cleanupRooms();

        const playerName = normalizeName(request.body?.playerName);
        const binding = normalizeBinding(request.body?.binding);
        const chat = normalizeChat(request.body?.chat);
        const maxPlayers = normalizeMaxPlayers(request.body?.maxPlayers);

        if (!binding.chatId) {
            return response.status(400).json({ error: 'missing_chat_id' });
        }

        const roomCode = createRoomCode();
        const clientId = createClientId();
        const room = {
            code: roomCode,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            binding,
            chat,
            maxPlayers,
            opId: 0,
            hostClientId: clientId,
            generation: { active: false, by: null },
            clients: new Map(),
            eventLog: [],
        };

        room.clients.set(clientId, createClient(clientId, playerName, 'host'));
        rooms.set(roomCode, room);
        broadcast(room, 'snapshot', buildSnapshot(room));

        return response.json({
            roomCode,
            clientId,
            role: 'host',
            maxPlayers: room.maxPlayers,
            snapshot: buildSnapshot(room),
        });
    });

    router.post('/room/join', (request, response) => {
        cleanupRooms();

        const roomCode = normalizeRoomCode(request.body?.roomCode);
        const playerName = normalizeName(request.body?.playerName);
        const room = rooms.get(roomCode);

        if (!room) {
            return response.status(404).json({ error: 'room_not_found' });
        }

        let clientId = String(request.body?.clientId || '');
        let client = clientId ? room.clients.get(clientId) : null;

        if (!client) {
            if (room.clients.size >= room.maxPlayers) {
                return response.status(409).json({ error: 'room_full' });
            }

            clientId = createClientId();
            client = createClient(clientId, playerName, 'guest');
            room.clients.set(clientId, client);
        } else {
            client.name = playerName;
            client.lastSeen = Date.now();
        }

        touch(room);
        broadcast(room, 'members', getMemberList(room));

        return response.json({
            roomCode,
            clientId,
            role: client.role,
            maxPlayers: room.maxPlayers,
            snapshot: buildSnapshot(room),
        });
    });

    router.get('/room/events', (request, response) => {
        cleanupRooms();

        const roomCode = normalizeRoomCode(request.query?.roomCode);
        const clientId = String(request.query?.clientId || '');
        const lastOpId = Number(request.query?.lastOpId || 0);
        const room = rooms.get(roomCode);
        const client = room?.clients.get(clientId);

        if (!room || !client) {
            return response.sendStatus(404);
        }

        response.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        });
        response.flushHeaders?.();

        client.response = response;
        client.lastSeen = Date.now();

        sendEvent(response, {
            type: 'hello',
            opId: room.opId,
            data: {
                role: client.role,
                clientId,
                members: getMemberList(room),
            },
        });

        const missedEvents = room.eventLog.filter(event => event.opId > lastOpId);
        if (missedEvents.length > 0) {
            for (const event of missedEvents) {
                sendEvent(response, event);
            }
        } else {
            sendEvent(response, {
                type: 'snapshot',
                opId: room.opId,
                data: buildSnapshot(room),
            });
        }

        const keepAlive = setInterval(() => {
            response.write(': keep-alive\n\n');
        }, 25000);

        request.on('close', () => {
            clearInterval(keepAlive);
            if (client.response === response) {
                client.response = null;
            }
            client.lastSeen = Date.now();
        });
    });

    router.post('/room/message', (request, response) => {
        const { room, client, error, status } = getRoomClient(request.body);
        if (error) {
            return response.status(status).json({ error });
        }

        const text = String(request.body?.text || '').trim();
        if (!text) {
            return response.status(400).json({ error: 'empty_message' });
        }

        const message = createUserMessage(text, client.name);
        room.chat.push(message);
        touch(room);
        const event = appendEvent(room, 'message', {
            message,
            index: room.chat.length - 1,
            members: getMemberList(room),
        });
        broadcastEvent(room, event);

        return response.json({ ok: true, opId: room.opId, message });
    });

    router.post('/room/action', (request, response) => {
        const { room, client, error, status } = getRoomClient(request.body);
        if (error) {
            return response.status(status).json({ error });
        }

        const action = String(request.body?.action || '');

        if (action === 'replace_snapshot') {
            room.chat = normalizeChat(request.body?.chat);
            room.binding = { ...room.binding, ...normalizeBinding(request.body?.binding) };
            touch(room);
            const event = appendEvent(room, 'snapshot', buildSnapshot(room));
            broadcastEvent(room, event);
            return response.json({ ok: true, opId: room.opId });
        }

        if (action === 'generation_start' || action === 'generation_end') {
            if (client.role !== 'host') {
                return response.status(403).json({ error: 'host_only' });
            }

            room.generation = {
                active: action === 'generation_start',
                by: action === 'generation_start' ? client.id : null,
            };
            touch(room);
            const event = appendEvent(room, 'generation', { generation: room.generation });
            broadcastEvent(room, event);
            return response.json({ ok: true, opId: room.opId });
        }

        if (action === 'resync') {
            return response.json({ ok: true, opId: room.opId, snapshot: buildSnapshot(room) });
        }

        return response.status(400).json({ error: 'unknown_action' });
    });
}

export async function exit() {
    for (const room of rooms.values()) {
        for (const client of room.clients.values()) {
            client.response?.end();
        }
    }
    rooms.clear();
}

function createClient(id, name, role) {
    return {
        id,
        name,
        role,
        joinedAt: Date.now(),
        lastSeen: Date.now(),
        response: null,
    };
}

function createUserMessage(text, name) {
    const speakerText = `[${name}] ${text}`;

    return {
        name,
        is_user: true,
        is_system: false,
        send_date: new Date().toISOString(),
        mes: speakerText,
        extra: {
            lan_party: true,
            player_name: name,
            raw_text: text,
        },
    };
}

function getRoomClient(body) {
    const roomCode = normalizeRoomCode(body?.roomCode);
    const clientId = String(body?.clientId || '');
    const room = rooms.get(roomCode);

    if (!room) {
        return { error: 'room_not_found', status: 404 };
    }

    const client = room.clients.get(clientId);
    if (!client) {
        return { error: 'client_not_found', status: 403 };
    }

    client.lastSeen = Date.now();
    return { room, client };
}

function buildSnapshot(room) {
    return {
        roomCode: room.code,
        binding: room.binding,
        chat: room.chat,
        opId: room.opId,
        generation: room.generation,
        members: getMemberList(room),
        maxPlayers: room.maxPlayers,
    };
}

function getMemberList(room) {
    return Array.from(room.clients.values()).map(client => ({
        id: client.id,
        name: client.name,
        role: client.role,
        online: Boolean(client.response),
        lastSeen: client.lastSeen,
    }));
}

function appendEvent(room, type, data) {
    room.opId += 1;
    const event = { type, opId: room.opId, data };
    room.eventLog.push(event);
    room.eventLog = room.eventLog.slice(-200);
    return event;
}

function broadcast(room, type, data) {
    const event = appendEvent(room, type, data);
    broadcastEvent(room, event);
}

function broadcastEvent(room, event) {
    for (const client of room.clients.values()) {
        if (client.response) {
            sendEvent(client.response, event);
        }
    }
}

function sendEvent(response, event) {
    response.write(`id: ${event.opId || 0}\n`);
    response.write(`event: ${event.type}\n`);
    response.write(`data: ${JSON.stringify(event)}\n\n`);
}

function touch(room) {
    room.updatedAt = Date.now();
}

function cleanupRooms() {
    const cutoff = Date.now() - ROOM_TTL_MS;
    for (const [code, room] of rooms.entries()) {
        if (room.updatedAt < cutoff) {
            for (const client of room.clients.values()) {
                client.response?.end();
            }
            rooms.delete(code);
        }
    }
}

function createRoomCode() {
    let code = '';
    do {
        code = Math.random().toString(36).slice(2, 8).toUpperCase();
    } while (rooms.has(code));
    return code;
}

function createClientId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeRoomCode(value) {
    return String(value || '').trim().toUpperCase();
}

function normalizeName(value) {
    const name = String(value || '').trim();
    return name.slice(0, 64) || 'Player';
}

function normalizeBinding(value) {
    const binding = value && typeof value === 'object' ? value : {};
    return {
        chatId: String(binding.chatId || ''),
        characterId: binding.characterId ?? null,
        groupId: binding.groupId ?? null,
        characterName: String(binding.characterName || ''),
    };
}

function normalizeChat(value) {
    if (!Array.isArray(value)) {
        return [];
    }

    return structuredClone(value).filter(message => message && typeof message === 'object');
}

function normalizeMaxPlayers(value) {
    const parsed = Number.parseInt(String(value ?? DEFAULT_MAX_PLAYERS), 10);
    if (!Number.isFinite(parsed)) {
        return DEFAULT_MAX_PLAYERS;
    }

    return Math.min(MAX_PLAYERS_LIMIT, Math.max(MIN_PLAYERS, parsed));
}

/**
 * @typedef {{
 *   code: string,
 *   createdAt: number,
 *   updatedAt: number,
 *   binding: { chatId: string, characterId: any, groupId: any, characterName: string },
 *   chat: object[],
 *   maxPlayers: number,
 *   opId: number,
 *   hostClientId: string,
 *   generation: { active: boolean, by: string | null },
 *   clients: Map<string, LanPartyClient>,
 *   eventLog: Array<{ type: string, opId: number, data: any }>,
 * }} LanPartyRoom
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   role: 'host' | 'guest',
 *   joinedAt: number,
 *   lastSeen: number,
 *   response: import('express').Response | null,
 * }} LanPartyClient
 */

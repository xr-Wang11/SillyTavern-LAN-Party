import {
    Generate,
    addOneMessage,
    characters,
    chat,
    eventSource,
    event_types,
    getCurrentChatId,
    getRequestHeaders,
    isGenerating,
    name1,
    saveChatConditional,
    this_chid,
} from '../../../script.js';
import { selected_group } from '../../group-chats.js';

const API_BASE = '/api/plugins/lan-party';
const STORAGE_KEY = 'lanPartyState';
const SYNC_DEBOUNCE_MS = 600;

const state = {
    active: false,
    roomCode: '',
    clientId: '',
    role: '',
    playerName: '',
    lastOpId: 0,
    eventSource: null,
    applyingRemote: false,
    syncingSnapshot: false,
    syncTimer: null,
    generationActive: false,
    binding: null,
};

let panel;

export function init() {
    renderPanel();
    bindCoreEvents();
    restoreState();
}

function renderPanel() {
    if (document.querySelector('#lan-party-panel')) {
        return;
    }

    const html = `
        <div id="lan-party-panel" class="lan-party-collapsed">
            <div class="lan-party-header">
                <span class="lan-party-title">LAN Party</span>
                <button id="lan-party-toggle" class="menu_button" title="Toggle LAN Party">LAN</button>
            </div>
            <div class="lan-party-body">
                <div class="lan-party-row">
                    <input id="lan-party-name" class="text_pole" maxlength="64" placeholder="Persona name">
                </div>
                <div class="lan-party-row">
                    <label for="lan-party-max">Max</label>
                    <input id="lan-party-max" class="text_pole" type="number" min="2" max="12" step="1" value="2" title="Room size. Only used before Create Room.">
                </div>
                <div class="lan-party-row">
                    <input id="lan-party-code" class="text_pole" maxlength="8" placeholder="Room code">
                    <button id="lan-party-join" class="menu_button">Join</button>
                </div>
                <div class="lan-party-actions">
                    <button id="lan-party-create" class="menu_button">Create Room</button>
                    <button id="lan-party-generate" class="menu_button" disabled>Generate AI</button>
                    <button id="lan-party-resync" class="menu_button" disabled>Resync</button>
                    <button id="lan-party-leave" class="menu_button" disabled>Leave</button>
                </div>
                <div id="lan-party-status" class="lan-party-status lan-party-muted">Idle</div>
                <div id="lan-party-members" class="lan-party-members"></div>
            </div>
        </div>`;

    document.body.insertAdjacentHTML('beforeend', html);
    panel = document.querySelector('#lan-party-panel');

    $('#lan-party-toggle').on('click', () => panel.classList.toggle('lan-party-collapsed'));
    $('#lan-party-create').on('click', createRoom);
    $('#lan-party-join').on('click', joinRoom);
    $('#lan-party-generate').on('click', generateAsHost);
    $('#lan-party-resync').on('click', pushSnapshot);
    $('#lan-party-leave').on('click', leaveRoom);
    $('#lan-party-name').val(name1 || 'Player').on('input', () => {
        state.playerName = getPlayerName();
        persistState();
    });
}

function bindCoreEvents() {
    const sendButton = document.querySelector('#send_but');
    const textarea = document.querySelector('#send_textarea');

    sendButton?.addEventListener('click', interceptSendClick, true);
    textarea?.addEventListener('keydown', interceptTextareaEnter, true);

    const schedule = () => scheduleSnapshotSync();
    for (const type of [
        event_types.MESSAGE_RECEIVED,
        event_types.MESSAGE_EDITED,
        event_types.MESSAGE_DELETED,
        event_types.MESSAGE_UPDATED,
        event_types.MESSAGE_SWIPED,
        event_types.GENERATION_ENDED,
    ]) {
        eventSource.on(type, schedule);
    }
}

function restoreState() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        if (saved.playerName) {
            $('#lan-party-name').val(saved.playerName);
            state.playerName = saved.playerName;
        }
        if (saved.roomCode) {
            $('#lan-party-code').val(saved.roomCode);
        }
    } catch {
        // Ignore stale local state.
    }
}

async function createRoom() {
    if (!getCurrentChatId()) {
        setStatus('Open a chat before creating a room.', true);
        return;
    }

    const payload = {
        playerName: getPlayerName(),
        binding: getBinding(),
        chat: cloneChat(),
        maxPlayers: getMaxPlayers(),
    };
    const data = await postJson('/room/create', payload);
    activateRoom(data);
    $('#lan-party-code').val(data.roomCode);
    setStatus(`Room created: ${data.roomCode}`);
}

async function joinRoom() {
    const roomCode = String($('#lan-party-code').val() || '').trim().toUpperCase();
    if (!roomCode) {
        setStatus('Enter a room code first.', true);
        return;
    }

    const data = await postJson('/room/join', {
        roomCode,
        clientId: state.clientId,
        playerName: getPlayerName(),
        binding: getBinding(),
    });

    activateRoom(data);
    await applySnapshot(data.snapshot, { save: false });
    setStatus(`Joined room ${data.roomCode}`);
}

function activateRoom(data) {
    disconnectEvents();
    state.active = true;
    state.roomCode = data.roomCode;
    state.clientId = data.clientId;
    state.role = data.role;
    state.lastOpId = data.snapshot?.opId || 0;
    state.binding = data.snapshot?.binding || getBinding();
    state.generationActive = Boolean(data.snapshot?.generation?.active);
    panel.classList.remove('lan-party-collapsed');
    persistState();
    updateControls(data.snapshot);
    connectEvents();
}

function connectEvents() {
    const params = new URLSearchParams({
        roomCode: state.roomCode,
        clientId: state.clientId,
        lastOpId: String(state.lastOpId || 0),
    });
    const source = new EventSource(`${API_BASE}/room/events?${params.toString()}`);
    state.eventSource = source;

    for (const type of ['hello', 'snapshot', 'message', 'members', 'generation']) {
        source.addEventListener(type, event => handleServerEvent(JSON.parse(event.data)));
    }

    source.onerror = () => {
        if (state.active) {
            setStatus('Connection interrupted. Reconnecting...', true);
        }
    };
}

function disconnectEvents() {
    if (state.eventSource) {
        state.eventSource.close();
        state.eventSource = null;
    }
}

async function handleServerEvent(event) {
    if (!event || Number(event.opId || 0) < state.lastOpId) {
        return;
    }

    state.lastOpId = Number(event.opId || state.lastOpId || 0);

    if (event.type === 'hello') {
        updateMembers(event.data?.members || []);
        return;
    }

    if (event.type === 'members') {
        updateMembers(event.data || []);
        return;
    }

    if (event.type === 'generation') {
        state.generationActive = Boolean(event.data?.generation?.active);
        updateControls();
        return;
    }

    if (event.type === 'message') {
        await applyMessage(event.data?.message);
        updateMembers(event.data?.members || []);
        return;
    }

    if (event.type === 'snapshot') {
        await applySnapshot(event.data, { save: canPersistCurrentChat(event.data?.binding) });
    }
}

async function interceptSendClick(event) {
    if (!state.active) {
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    await sendPlayerMessage();
}

async function interceptTextareaEnter(event) {
    if (!state.active || event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    await sendPlayerMessage();
}

async function sendPlayerMessage() {
    const textarea = $('#send_textarea');
    const text = String(textarea.val() || '').trim();
    if (!text) {
        return;
    }

    textarea.val('').trigger('input');
    await postJson('/room/message', {
        roomCode: state.roomCode,
        clientId: state.clientId,
        text,
    });
}

async function generateAsHost() {
    if (!state.active || state.role !== 'host') {
        setStatus('Only the host can generate AI in a LAN Party room.', true);
        return;
    }

    if (isGenerating() || state.generationActive) {
        setStatus('Generation is already running.', true);
        return;
    }

    const pendingText = String($('#send_textarea').val() || '').trim();
    if (pendingText) {
        await sendPlayerMessage();
        await delay(150);
    }

    await postJson('/room/action', {
        roomCode: state.roomCode,
        clientId: state.clientId,
        action: 'generation_start',
    });

    try {
        await Generate('normal');
        await delay(300);
        await pushSnapshot();
    } finally {
        await postJson('/room/action', {
            roomCode: state.roomCode,
            clientId: state.clientId,
            action: 'generation_end',
        });
        await delay(300);
        await pushSnapshot();
    }
}

async function pushSnapshot() {
    if (!state.active || state.applyingRemote || state.syncingSnapshot) {
        return;
    }

    state.syncingSnapshot = true;
    try {
        await postJson('/room/action', {
            roomCode: state.roomCode,
            clientId: state.clientId,
            action: 'replace_snapshot',
            binding: getBinding(),
            chat: cloneChat(),
        });
        setStatus(`Synced room ${state.roomCode}`);
    } finally {
        state.syncingSnapshot = false;
    }
}

function scheduleSnapshotSync() {
    if (!state.active || state.applyingRemote) {
        return;
    }

    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(pushSnapshot, SYNC_DEBOUNCE_MS);
}

async function applyMessage(message) {
    if (!message || typeof message !== 'object') {
        return;
    }

    state.applyingRemote = true;
    try {
        const cloned = structuredClone(message);
        chat.push(cloned);
        addOneMessage(cloned);
        if (canPersistCurrentChat(state.binding)) {
            await saveChatConditional();
        }
        setStatus(`Room ${state.roomCode}: message synced`);
    } finally {
        state.applyingRemote = false;
    }
}

async function applySnapshot(snapshot, { save = false } = {}) {
    if (!snapshot || !Array.isArray(snapshot.chat)) {
        return;
    }

    state.applyingRemote = true;
    try {
        state.binding = snapshot.binding || state.binding;
        state.generationActive = Boolean(snapshot.generation?.active);
        chat.splice(0, chat.length, ...structuredClone(snapshot.chat));
        $('#chat').empty();
        for (const message of chat) {
            addOneMessage(message, { scroll: false });
        }
        if (save) {
            await saveChatConditional();
        }
        updateControls(snapshot);
        if (!canPersistCurrentChat(snapshot.binding)) {
            setStatus(`Room ${state.roomCode} synced in view. Open the bound chat to save locally.`, true);
        } else {
            setStatus(`Room ${state.roomCode} synced`);
        }
    } finally {
        state.applyingRemote = false;
    }
}

function leaveRoom() {
    disconnectEvents();
    state.active = false;
    state.roomCode = '';
    state.role = '';
    state.lastOpId = 0;
    state.generationActive = false;
    state.binding = null;
    updateControls();
    updateMembers([]);
    persistState();
    setStatus('Left room');
}

async function postJson(path, body) {
    const response = await fetch(`${API_BASE}${path}`, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify(body),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message = data?.error || `${response.status} ${response.statusText}`;
        setStatus(message, true);
        throw new Error(message);
    }

    return data;
}

function getBinding() {
    const character = this_chid !== undefined ? characters[this_chid] : null;
    return {
        chatId: getCurrentChatId() || '',
        characterId: this_chid ?? null,
        groupId: selected_group || null,
        characterName: character?.name || '',
    };
}

function canPersistCurrentChat(binding = state.binding) {
    return Boolean(binding?.chatId && binding.chatId === getCurrentChatId());
}

function cloneChat() {
    return structuredClone(chat);
}

function getPlayerName() {
    return String($('#lan-party-name').val() || name1 || 'Player').trim().slice(0, 64) || 'Player';
}

function getMaxPlayers() {
    const value = Number.parseInt(String($('#lan-party-max').val() || '2'), 10);
    if (!Number.isFinite(value)) {
        return 2;
    }

    return Math.min(12, Math.max(2, value));
}

function updateControls(snapshot = null) {
    const active = state.active;
    const isHost = state.role === 'host';
    const generationActive = state.generationActive || Boolean(snapshot?.generation?.active);
    $('#lan-party-create').prop('disabled', active);
    $('#lan-party-join').prop('disabled', active);
    $('#lan-party-generate').prop('disabled', !active || !isHost || generationActive);
    $('#lan-party-resync').prop('disabled', !active);
    $('#lan-party-leave').prop('disabled', !active);
    $('#lan-party-code').prop('disabled', active);
    $('#lan-party-max').prop('disabled', active);
    if (snapshot?.members) {
        updateMembers(snapshot.members);
    }
}

function updateMembers(members) {
    if (!Array.isArray(members) || members.length === 0) {
        $('#lan-party-members').text('');
        return;
    }

    const text = members
        .map(member => `${member.role === 'host' ? 'Host' : 'Guest'}: ${member.name}${member.online ? '' : ' (offline)'}`)
        .join(' | ');
    $('#lan-party-members').text(text);
}

function setStatus(message, isWarning = false) {
    $('#lan-party-status')
        .toggleClass('lan-party-muted', !isWarning)
        .text(message);
}

function persistState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
        roomCode: state.roomCode || $('#lan-party-code').val() || '',
        clientId: state.clientId,
        playerName: getPlayerName(),
    }));
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

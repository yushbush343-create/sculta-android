const relayInput = document.getElementById('mcp-relay-url');
const startButton = document.getElementById('mcp-start');
const stopButton = document.getElementById('mcp-stop');
const copyButton = document.getElementById('mcp-copy');
const endpointText = document.getElementById('mcp-endpoint');
const connectCodeText = document.getElementById('mcp-connect-code');
const copyCodeButton = document.getElementById('mcp-copy-code');
const detailText = document.getElementById('mcp-detail');
const statePill = document.getElementById('mcp-state-pill');

const rotateButton = document.getElementById('mcp-rotate');
rotateButton.disabled = !window.NativeBridge?.rotateMcpCredentials;
rotateButton.onclick = () => {
  if (!window.confirm('Disconnect this phone and replace the private code? All clients must pair again.')) return;
  connectCode = '';
  copyCodeButton.disabled = true;
  NativeBridge.rotateMcpCredentials();
};

let endpoint = '';
let connectCode = '';

function readNativeSettings() {
  try {
    if (!window.NativeBridge?.getMcpSettings) return;
    const settings = JSON.parse(NativeBridge.getMcpSettings());
    relayInput.value = settings.relayUrl || relayInput.value || '';
    endpoint = settings.endpoint || '';
    connectCode = settings.connectCode || '';
    endpointText.textContent = endpoint || 'Start the tunnel to register this phone.';
    connectCodeText.textContent = connectCode ? 'Private code hidden' : 'Generated on this device.';
    copyCodeButton.disabled = !connectCode;
    copyButton.disabled = !endpoint;
    if (settings.running) {
      statePill.textContent = 'CONNECTING';
      startButton.disabled = true;
      stopButton.disabled = false;
    }
  } catch (error) {
    detailText.textContent = 'Could not read Android MCP settings: ' + error.message;
  }
}

function showState(state) {
  if(['stopped','rotated','error','reconnecting'].includes(state.state))
    window.dispatchEvent(new CustomEvent('sculta-disconnected',{detail:state.state}));
  if (state.state === 'rotated') readNativeSettings();
  const labels = {
    rotated: 'OFFLINE',
    stopped: 'OFFLINE',
    starting: 'STARTING',
    connecting: 'CONNECTING',
    connected: 'CONNECTED',
    reconnecting: 'RECONNECTING',
    error: 'ERROR'
  };
  statePill.textContent = labels[state.state] || String(state.state || 'UNKNOWN').toUpperCase();
  statePill.dataset.state = state.state || 'unknown';
  detailText.textContent = state.detail || '';
  if (state.url) {
    endpoint = state.url;
    endpointText.textContent = endpoint;
    copyButton.disabled = false;
  }
  const active = ['starting', 'connecting', 'connected', 'reconnecting'].includes(state.state);
  startButton.disabled = active;
  stopButton.disabled = !active && state.state !== 'error';
  if (state.state === 'error') startButton.disabled = false;
  if (state.state === 'stopped') {
    startButton.disabled = false;
    stopButton.disabled = true;
  }
}

window.onMcpStatus = showState;

startButton.addEventListener('click', () => {
  const relay = relayInput.value.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^/]+$/i.test(relay)) {
    detailText.textContent = 'Enter your deployed Vercel relay URL, for example https://sculta-mcp.vercel.app.';
    relayInput.focus();
    return;
  }
  startButton.disabled = true;
  statePill.textContent = 'STARTING';
  detailText.textContent = "Connecting Sculta to the permanent Vercel relay over secure HTTPS…";
  try {
    NativeBridge.startMcpTunnel(relay);
    readNativeSettings();
  } catch (error) {
    showState({ state: 'error', detail: error.message || String(error) });
  }
});

stopButton.addEventListener('click', () => {
  try {
    NativeBridge.stopMcpTunnel();
    endpoint = '';
    endpointText.textContent = 'Start the relay connection to register this phone.';
    copyButton.disabled = true;
  } catch (error) {
    detailText.textContent = error.message || String(error);
  }
});

copyCodeButton.addEventListener('click', () => {
  if (!connectCode) return;
  try {
    NativeBridge.copyMcpUrl(connectCode);
    detailText.textContent = 'Private Connect Code copied. Use it with sculta_connect in your ChatGPT session.';
  } catch (error) {
    detailText.textContent = error.message || String(error);
  }
});

copyButton.addEventListener('click', () => {
  if (!endpoint) return;
  try {
    NativeBridge.copyMcpUrl(endpoint);
    detailText.textContent = 'Permanent MCP URL copied to clipboard.';
  } catch (error) {
    detailText.textContent = error.message || String(error);
  }
});

readNativeSettings();

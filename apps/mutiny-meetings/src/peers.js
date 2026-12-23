// One offerer per pair. Pre-negotiate both media slots so muting and presenting
// never restart the game or require renegotiation.
export function connections(self, callbacks, iceServers = []) {
  const peers = new Map();
  let mic = null,
    display = null,
    closed = false;
  const signal = (to, data) => callbacks.signal({ to, data });
  function add(person) {
    const id = person.id;
    const pc = new RTCPeerConnection({ iceServers });
    const audio = self < id ? pc.addTransceiver("audio", { direction: "sendrecv" }) : null;
    const video = self < id ? pc.addTransceiver("video", { direction: "sendrecv" }) : null;
    const sound = document.createElement("audio");
    sound.autoplay = true;
    sound.playsInline = true;
    document.body.append(sound);
    const link = {
      pc,
      audio,
      video,
      sound,
      id,
      candidates: [],
      name: person.name,
      channel: null,
      stream: null,
    };
    peers.set(id, link);
    // Some networks expose no ICE candidates and never report a failed connection.
    link.watchdog = setTimeout(() => {
      if (link.channel?.readyState === "open" || pc.connectionState === "failed") return;
      link.timedOut = true;
      callbacks.warn(
        "Voice and chat haven’t connected. You can still walk together and use a separate call.",
      );
      callbacks.state();
    }, 15000);
    if (mic && audio) audio.sender.replaceTrack(mic);
    if (display && video) video.sender.replaceTrack(display);
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) signal(id, { type: "ice", candidate: candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed")
        callbacks.warn(
          "Direct voice could not connect to " +
            person.name +
            ". Try another network or use your call for audio.",
        );
      callbacks.state();
    };
    pc.ontrack = ({ track }) => {
      const stream = new MediaStream([track]);
      if (track.kind === "audio") {
        sound.srcObject = stream;
        const play = () => sound.play().catch(() => callbacks.blocked());
        track.onunmute = play;
        play();
      } else {
        link.stream = stream;
        if (link.presenting) callbacks.screen(id, stream, person.name);
        track.onunmute = () => {
          if (link.presenting) callbacks.screen(id, stream, person.name);
        };
        track.onmute = () => callbacks.screen(id, null);
      }
    };
    function attach(channel) {
      link.channel = channel;
      channel.onopen = () => {
        clearTimeout(link.watchdog);
        link.timedOut = false;
        callbacks.state();
        if (display) channel.send(JSON.stringify({ screen: true }));
      };
      channel.onmessage = (e) => {
        if (typeof e.data !== "string" || e.data.length > 1024) return;
        let msg;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (!msg) return;
        if (typeof msg.chat === "string") callbacks.chat(person.name, msg.chat.slice(0, 300));
        if (typeof msg.screen === "boolean") {
          link.presenting = msg.screen;
          callbacks.screen(id, msg.screen ? link.stream : null, person.name);
        }
        if (msg.want && typeof msg.want === "string") callbacks.want?.(id, msg.want, pc);
        if (msg.pose) callbacks.pose(id, msg.pose, msg.stage);
      };
    }
    pc.ondatachannel = (e) => {
      if (e.channel.label === "room") attach(e.channel);
      else if (e.channel.label.startsWith("project:")) callbacks.file?.(id, e.channel);
      else e.channel.close();
    };
    if (self < id) {
      attach(pc.createDataChannel("room"));
      pc.createOffer()
        .then(async (offer) => {
          await pc.setLocalDescription(offer);
          signal(id, { type: "offer", sdp: offer.sdp });
        })
        .catch(() => callbacks.warn("Couldn’t start a direct connection."));
    }
  }
  function drop(id) {
    const link = peers.get(id);
    if (!link) return;
    peers.delete(id);
    clearTimeout(link.watchdog);
    link.pc.close();
    link.sound.srcObject = null;
    link.sound.remove();
    callbacks.screen(id, null);
  }
  function send(data) {
    const body = JSON.stringify(data);
    for (const { channel } of peers.values())
      if (channel?.readyState === "open" && channel.bufferedAmount < 65536) channel.send(body);
  }
  async function stopDisplay() {
    display?.stop();
    display = null;
    callbacks.screen(self, null);
    send({ screen: false });
    await Promise.all([...peers.values()].map((link) => link.video?.sender.replaceTrack(null)));
  }
  function mute() {
    mic?.stop();
    mic = null;
    for (const { audio } of peers.values()) void audio?.sender.replaceTrack(null);
    callbacks.state();
  }
  return {
    update(people) {
      for (const id of peers.keys()) if (!people.some((p) => p.id === id)) drop(id);
      if (typeof RTCPeerConnection === "undefined") return;
      for (const person of people) if (!peers.has(person.id)) add(person);
    },
    async receive({ sender, payload }) {
      const link = peers.get(sender);
      if (!link) return;
      const { pc, candidates } = link;
      if (payload.type === "ice") {
        if (pc.remoteDescription) await pc.addIceCandidate(payload.candidate);
        else candidates.push(payload.candidate);
        return;
      }
      if ((payload.type === "offer") !== sender < self) return;
      await pc.setRemoteDescription({ type: payload.type, sdp: payload.sdp });
      for (const c of candidates.splice(0)) await pc.addIceCandidate(c);
      if (payload.type === "offer") {
        // The answerer must use the offered transceivers. Creating a second
        // pair would attach its microphone and screen to unnegotiated tracks.
        for (const transceiver of pc.getTransceivers()) {
          const kind = transceiver.receiver.track.kind;
          if (kind !== "audio" && kind !== "video") continue;
          link[kind] = transceiver;
          transceiver.direction = "sendrecv";
          await transceiver.sender.replaceTrack(kind === "audio" ? mic : display);
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        signal(sender, { type: "answer", sdp: answer.sdp });
      }
    },
    async toggleMic() {
      if (mic) return mute();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const track = stream.getAudioTracks()[0];
      if (closed) {
        track.stop();
        return;
      }
      mic = track;
      mic.onended = mute;
      try {
        await Promise.all([...peers.values()].map((link) => link.audio?.sender.replaceTrack(mic)));
      } catch (err) {
        mute();
        throw err;
      }
      callbacks.state();
    },
    async present() {
      if (display) return stopDisplay();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 24 } },
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      if (closed) {
        track.stop();
        return;
      }
      display = track;
      display.onended = stopDisplay;
      await Promise.all([...peers.values()].map((link) => link.video?.sender.replaceTrack(track)));
      send({ screen: true });
      callbacks.screen(self, stream, "You");
    },
    listen() {
      for (const { sound } of peers.values()) if (sound.srcObject) sound.play().catch(callbacks.blocked);
    },
    connected: (id) => peers.get(id)?.channel?.readyState === "open",
    state: (id) => (peers.get(id)?.timedOut ? "failed" : peers.get(id)?.pc.connectionState),
    muted: () => !mic,
    presenting: () => !!display,
    send,
    close() {
      closed = true;
      for (const id of peers.keys()) drop(id);
      mic?.stop();
      display?.stop();
    },
  };
}

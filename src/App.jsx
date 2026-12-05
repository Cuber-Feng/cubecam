import { useEffect, useRef, useState } from 'react';
import { genScramble } from './tools/helper.js';

const IDEAL_WIDTH = 1920;
const IDEAL_HEIGHT = 1080;

const CROPS = [
  { label: 'Original', ratio: null },
  { label: 'Portrait 9:16', ratio: 9 / 16 },
  { label: 'Portrait 3:4', ratio: 3 / 4 },
  { label: 'Landscape 16:9', ratio: 16 / 9 },
  { label: 'Landscape 4:3', ratio: 4 / 3 },
  { label: 'Square 1:1', ratio: 1 },
];

const EVENTS = [
  { label: '3x3', value: '3x3' },
  { label: '3x3 OH', value: '3x3oh' },
  { label: '3x3 BF', value: '3x3bf' },
  { label: 'Megaminx', value: 'mega' },
  { label: 'FTO', value: 'fto' }
];

function fmt(ms) {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return m ? `${m}:${(s % 60).toFixed(2).padStart(5, '0')}` : s.toFixed(2);
}

export default function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  // 计时器状态每帧都在变，放 ref 里，避免触发 React 重渲染
  const timerRef = useRef({ state: 'idle', startTime: 0, elapsed: 0, holdTimeout: null });
  const [recording, setRecording] = useState(false);
  const cropRef = useRef({ ratio: null, offset: 0 });
  const [cropIdx, setCropIdx] = useState(0);
  const [offset, setOffset] = useState(0); // -1 ~ 1，在可裁切的方向上平移
  const [event, setEvent] = useState('3x3');
  const [nextScramble, setNextScramble] = useState(true); // 用于触发 scramble 更新
  const [scramble, setScramble] = useState(genScramble(event));
  const [flipHorizontal, setFlipHorizontal] = useState(false);
  const flipRef = useRef(false);
  const microphoneSwitchRef = useRef(0);

  const [cameras, setCameras] = useState([]);
  const [microphones, setMicrophones] = useState([]);

  const [selectedCamera, setSelectedCamera] = useState('');
  const [selectedMicrophone, setSelectedMicrophone] = useState('');

  async function getDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameraList = devices.filter(
      (device) => device.kind === 'videoinput'
    );

    const microphoneList = devices.filter(
      (device) => device.kind === 'audioinput'
    );

    setCameras(cameraList);
    setMicrophones(microphoneList);

    if (!selectedCamera && cameraList.length) {
      setSelectedCamera(cameraList[0].deviceId);
    }

    if (!selectedMicrophone && microphoneList.length) {
      setSelectedMicrophone(microphoneList[0].deviceId);
    }
  }

  useEffect(() => {
    async function initDevices() {
      try {
        const permissionStream =
          await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true,
          });

        permissionStream.getTracks().forEach((track) => track.stop());

        await getDevices();
      } catch (error) {
        console.error('Device initialization failed:', error);
      }
    }

    initDevices();

    navigator.mediaDevices.addEventListener(
      'devicechange',
      getDevices
    );

    return () => {
      navigator.mediaDevices.removeEventListener(
        'devicechange',
        getDevices
      );
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    const cv = canvasRef.current;
    const ctx = cv.getContext('2d');
    const timer = timerRef.current;
    let cancelled = false;
    let frameHandle;

    // ---------- 每帧绘制：视频 + 计时器 ----------
    function draw() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const { ratio, offset } = cropRef.current;

      // 计算要从源画面里取多大的一块 (sw × sh)
      let sw = vw;
      let sh = vh;
      if (ratio) {
        if (vw / vh > ratio) sw = Math.round(vh * ratio); // 源更宽：裁左右
        else sh = Math.round(vw / ratio);                 // 源更高：裁上下
      }
      // offset: -1 贴最左/最上，0 居中，1 贴最右/最下
      const sx = ((vw - sw) / 2) * (1 + offset);
      const sy = ((vh - sh) / 2) * (1 + offset);

      const w = sw;
      const h = sh;
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      // ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
      if (flipRef.current) {
        ctx.save();
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }

      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);

      if (flipRef.current) {
        ctx.restore();
      }

      const t = timer.state === 'running' ? performance.now() - timer.startTime : timer.elapsed;
      const fontSize = Math.round(h * 0.08); // 字号随画面高度缩放
      ctx.font = `bold ${fontSize}px monospace`;
      ctx.textAlign = 'center';
      ctx.lineWidth = fontSize / 12;
      ctx.strokeStyle = 'rgba(0,0,0,.8)';
      ctx.fillStyle =
        timer.state === 'ready' ? '#2ecc71' : timer.state === 'holding' ? '#e74c3c' : '#fff';
      const text = fmt(t);
      ctx.strokeText(text, w / 2, fontSize * 1.15);
      ctx.fillText(text, w / 2, fontSize * 1.15);

      frameHandle = video.requestVideoFrameCallback(draw);
    }

    // ---------- 摄像头 ----------
    async function init() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: {
            width: { ideal: IDEAL_WIDTH },
            height: { ideal: IDEAL_HEIGHT },
            frameRate: { ideal: 30 }
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();
        draw();
      } catch (err) {
        if (!cancelled) console.error('摄像头启动失败：', err);
      }
    }

    // ---------- 魔方计时器：空格 ----------
    // 按住 0.3s 变绿(ready)，松开开始；运行中再按一下停止
    function onKeyDown(e) {
      e.preventDefault(); // 防止空格触发按钮点击/页面滚动
      if (e.repeat) return;
      if (timer.state === 'running') {
        timer.elapsed = performance.now() - timer.startTime;
        setNextScramble(prev => !prev); // 计时结束，生成下一条 scramble;
        timer.state = 'idle';
      } else if (e.code == 'Space' && timer.state === 'idle') {
        timer.state = 'holding';
        timer.holdTimeout = setTimeout(() => (timer.state = 'ready'), 300);
      } else if (e.code == 'ArrowRight' && timer.state == 'idle') {
        setNextScramble(prev => !prev); // 计时结束，生成下一条 scramble;
      } else if (e.code == 'KeyR' && timer.state == 'idle') {
        timer.elapsed = 0;
      }
    }

    function onKeyUp(e) {
      if (e.code !== 'Space') return;
      e.preventDefault(); // 按钮对空格的激活发生在 keyup
      clearTimeout(timer.holdTimeout);
      if (timer.state === 'ready') {
        timer.state = 'running';
        timer.startTime = performance.now();
      } else if (timer.state === 'holding') {
        timer.state = 'idle';
      }
    }

    addEventListener('keydown', onKeyDown);
    addEventListener('keyup', onKeyUp);
    init();

    return () => {
      cancelled = true;
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      clearTimeout(timer.holdTimeout);
      if (frameHandle) video.cancelVideoFrameCallback(frameHandle);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!selectedMicrophone || !streamRef.current) return;

    let cancelled = false;
    const switchId = ++microphoneSwitchRef.current;

    async function switchMicrophone() {
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: selectedMicrophone },
          },
          video: false,
        });

        if (cancelled || switchId !== microphoneSwitchRef.current) {
          audioStream.getTracks().forEach((track) => track.stop());
          return;
        }

        const stream = streamRef.current;
        if (!stream) {
          audioStream.getTracks().forEach((track) => track.stop());
          return;
        }

        const oldTracks = stream.getAudioTracks();
        const newTrack = audioStream.getAudioTracks()[0];
        if (newTrack) {
          oldTracks.forEach((track) => stream.removeTrack(track));
          stream.addTrack(newTrack);
        }
        oldTracks.forEach((track) => track.stop());
        audioStream.getTracks().forEach((track) => {
          if (track !== newTrack) track.stop();
        });
      } catch (error) {
        if (!cancelled) {
          console.error('Microphone switch failed:', error);
        }
      }
    }

    switchMicrophone();

    return () => {
      cancelled = true;
    };
  }, [selectedMicrophone]);

  useEffect(() => {
    flipRef.current = flipHorizontal;
  }, [flipHorizontal]);

  useEffect(() => {
    cropRef.current = { ratio: CROPS[cropIdx].ratio, offset };
  }, [cropIdx, offset]);

  // update scramble when event or nextScramble changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setScramble(genScramble(event));
  }, [nextScramble, event]);

  // ---------- 录制 ----------
  function toggleRecording(e) {
    e.currentTarget.blur();

    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
      return;
    }

    const out = canvasRef.current.captureStream(30);
    const audioTracks = streamRef.current?.getAudioTracks() ?? [];
    audioTracks.forEach((t) => out.addTrack(t));

    // 优先选择 Resolve 兼容性更好的编码组合
    const mimeCandidates = [
      'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', // H.264 + AAC
      'video/mp4;codecs="avc1,mp4a.40.2"',       // H.264 + AAC
      'video/webm;codecs="vp9,opus"',            // VP9 + Opus
      'video/webm;codecs="vp8,opus"',            // VP8 + Opus
    ];

    const mime = mimeCandidates.find((m) =>
      MediaRecorder.isTypeSupported(m),
    );

    if (!mime) {
      alert('Your browser does not support the required video formats.');
      out.getTracks().forEach((t) => t.stop());
      return;
    }

    const recorder = new MediaRecorder(out, {
      mimeType: mime,
      videoBitsPerSecond: 5_000_000,
      audioBitsPerSecond: 128_000,
    });

    const chunks = [];

    recorder.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      const actualMime = recorder.mimeType;
      const blob = new Blob(chunks, { type: actualMime });

      const a = document.createElement('a');
      const date = new Date().toISOString().slice(0, 10);

      a.href = URL.createObjectURL(blob);

      const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
      a.download = `${event}_${date}.${ext}`;

      a.click();

      setTimeout(() => URL.revokeObjectURL(a.href), 1000);

      out.getTracks().forEach((t) => t.stop());
      setRecording(false);
    };

    // recorder.start(1000);
    recorder.start();
    recorderRef.current = recorder;
    setRecording(true);
  }



  return (
    <div className="app">
      <div className="above">
        <label>
          Event:
          <select
            value={event}
            disabled={recording}
            onChange={(e) => {
              setEvent(e.target.value);
            }}
          >
            {EVENTS.map((c) => (
              <option key={c.label} value={c.value}>{c.label}</option>
            ))}
          </select>
        </label>
        <div className="scramble">
          {scramble}
        </div>
      </div>
      <video ref={videoRef} autoPlay playsInline muted hidden />
      <canvas ref={canvasRef} />
      <div className="below">
        <div className="controls">
          <label>
            Crop:
            <select
              value={cropIdx}
              disabled={recording}
              onChange={(e) => {
                setCropIdx(Number(e.target.value));
                e.target.blur();
              }}
            >
              {CROPS.map((c, i) => (
                <option key={c.label} value={i}>{c.label}</option>
              ))}
            </select>
          </label>
          <label>
            Position:
            <input
              type="range"
              min="-1"
              max="1"
              step="0.01"
              value={offset}
              onChange={(e) => setOffset(Number(e.target.value))}
              onPointerUp={(e) => e.currentTarget.blur()}
            />
          </label>

          <label className="switch-label">
            Mirror:
            <input
              type="checkbox"
              checked={flipHorizontal}
              onChange={(e) => setFlipHorizontal(e.target.checked)}
            />
          </label>
        </div>
        <button onClick={toggleRecording} className={recording ? 'on-rec' : ''}>
          {recording ? 'Stop' : 'Record'}
        </button>
      </div>
      <div>
        <div className="device-settings">
          <label>
            Camera
            <select
              value={selectedCamera}
              onChange={(e) => setSelectedCamera(e.target.value)}
            >
              {cameras.map((camera, index) => (
                <option key={camera.deviceId} value={camera.deviceId}>
                  {camera.label || `Camera ${index + 1}`}
                </option>
              ))}
            </select>
          </label>

          <label>
            Microphone
            <select
              value={selectedMicrophone}
              disabled={recording}
              onChange={(e) => setSelectedMicrophone(e.target.value)}
            >
              {microphones.map((mic, index) => (
                <option key={mic.deviceId} value={mic.deviceId}>
                  {mic.label || `Microphone ${index + 1}`}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}

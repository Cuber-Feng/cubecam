import { useCallback, useEffect, useRef, useState } from 'react';
import { genScramble } from './tools/helper.js';

const DEFAULT_TIMER_POS = { x: 0.5, y: 0.075 };
const FALLBACK_WIDTH = 1920;
const FALLBACK_HEIGHT = 1080;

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
  { label: 'FTO', value: 'fto' },
];

function buildResolutionCandidates(maxWidth, maxHeight) {
  const candidates = [];
  const seen = new Set();

  const addExact = (w, h) => {
    if (!w || !h || w > maxWidth || h > maxHeight) return;
    const key = `${w}x${h}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({
      exact: true,
      constraint: { width: { exact: w }, height: { exact: h } },
    });
  };

  // Prefer native 16:9 / 4:3 modes when maxWidth and maxHeight come from mixed
  // sensor formats (e.g. 1920x1080 + Center Stage 1552x1552) so ideal matching
  // does not fall back to the square 1552x1552 format.
  addExact(maxWidth, maxHeight);
  addExact(maxWidth, Math.round((maxWidth * 9) / 16));
  addExact(maxWidth, Math.round((maxWidth * 3) / 4));

  const standardModes = [
    [3840, 2160],
    [2560, 1440],
    [1920, 1080],
    [1600, 1200],
    [1280, 720],
  ];
  for (const [w, h] of standardModes) {
    addExact(w, h);
  }

  candidates.push({
    exact: false,
    constraint: { width: { ideal: maxWidth }, height: { ideal: maxHeight } },
  });

  return candidates;
}

async function openCameraStream(deviceId, isCancelled) {
  const baseVideo = deviceId ? { deviceId: { exact: deviceId } } : true;
  let stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: baseVideo,
  });

  if (isCancelled()) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  const track = stream.getVideoTracks()[0];
  if (!track) return stream;

  const capabilities = track.getCapabilities?.();
  const maxWidth = capabilities?.width?.max;
  const maxHeight = capabilities?.height?.max;

  if (maxWidth && maxHeight) {
    const initial = track.getSettings?.() ?? {};
    if (initial.width !== maxWidth || initial.height !== maxHeight) {
      const candidates = buildResolutionCandidates(maxWidth, maxHeight);

      let maximized = false;
      for (const { exact, constraint } of candidates) {
        try {
          await track.applyConstraints(constraint);
          const updated = track.getSettings?.() ?? {};
          if (
            exact &&
            updated.width === constraint.width.exact &&
            updated.height === constraint.height.exact
          ) {
            maximized = true;
            break;
          }
          if (
            !exact &&
            updated.width &&
            updated.height &&
            (updated.width !== initial.width ||
              updated.height !== initial.height ||
              updated.width > 640)
          ) {
            maximized = true;
            break;
          }
        } catch (error) {
          console.warn('Camera resolution constraint rejected:', error);
        }
      }

      if (!maximized && !isCancelled()) {
        for (const { constraint } of candidates) {
          try {
            const reopened = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
                ...constraint,
              },
            });
            if (isCancelled()) {
              reopened.getTracks().forEach((t) => t.stop());
              stream.getTracks().forEach((t) => t.stop());
              return null;
            }
            stream.getTracks().forEach((t) => t.stop());
            stream = reopened;
            break;
          } catch (error) {
            console.warn('High resolution reopen rejected:', error);
          }
        }
      }
    }
  } else {
    try {
      await track.applyConstraints({
        width: { ideal: FALLBACK_WIDTH },
        height: { ideal: FALLBACK_HEIGHT },
      });
    } catch (error) {
      console.warn('Fallback resolution constraint rejected:', error);
    }
  }

  if (isCancelled()) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  return stream;
}

function fmt(ms) {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return m ? `${m}:${(s % 60).toFixed(2).padStart(5, '0')}` : s.toFixed(2);
}

export default function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const videoStreamRef = useRef(null);
  const audioStreamRef = useRef(null);
  const recorderRef = useRef(null);
  // 计时器状态每帧都在变，放 ref 里，避免触发 React 重渲染
  const timerRef = useRef({ state: 'idle', startTime: 0, elapsed: 0, holdTimeout: null });
  const timerPosRef = useRef({ ...DEFAULT_TIMER_POS });
  const timerBoundsRef = useRef(null);
  const dragRef = useRef(null);
  const [timerHover, setTimerHover] = useState(false);
  const [timerDragging, setTimerDragging] = useState(false);
  const [recording, setRecording] = useState(false);
  const cropRef = useRef({ ratio: null, offset: 0 });
  const [cropIdx, setCropIdx] = useState(0);
  const [offset, setOffset] = useState(0); // -1 ~ 1，在可裁切的方向上平移
  const [event, setEvent] = useState('3x3');
  const eventRef = useRef('3x3');
  const [scramble, setScramble] = useState(() => genScramble('3x3'));
  const [flipHorizontal, setFlipHorizontal] = useState(false);
  const flipRef = useRef(false);
  const cameraSwitchRef = useRef(0);
  const microphoneSwitchRef = useRef(0);

  const [cameras, setCameras] = useState([]);
  const [microphones, setMicrophones] = useState([]);

  const [selectedCamera, setSelectedCamera] = useState('');
  const [selectedMicrophone, setSelectedMicrophone] = useState('');
  const [sourceResolution, setSourceResolution] = useState('');
  const sourceResolutionRef = useRef('');

  const getDevices = useCallback(async () => {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameraList = devices.filter(
      (device) => device.kind === 'videoinput'
    );
    const microphoneList = devices.filter(
      (device) => device.kind === 'audioinput'
    );

    setCameras(cameraList);
    setMicrophones(microphoneList);

    setSelectedCamera((current) =>
      current && cameraList.some((c) => c.deviceId === current)
        ? current
        : (cameraList[0]?.deviceId ?? '')
    );

    setSelectedMicrophone((current) =>
      current && microphoneList.some((m) => m.deviceId === current)
        ? current
        : (microphoneList[0]?.deviceId ?? '')
    );

    return { cameraList, microphoneList };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function initDevices() {
      try {
        const existing = await navigator.mediaDevices.enumerateDevices();
        const hasLabels = existing.some((d) => Boolean(d.label));

        if (!hasLabels) {
          const permissionRequests = [
            { video: true, audio: true },
            { video: true },
            { audio: true },
          ];
          for (const constraints of permissionRequests) {
            try {
              const permissionStream =
                await navigator.mediaDevices.getUserMedia(constraints);
              permissionStream.getTracks().forEach((track) => track.stop());
              break;
            } catch (error) {
              console.warn('Permission probe failed for', constraints, error);
            }
          }
        }

        if (!cancelled) {
          await getDevices();
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Device initialization failed:', error);
        }
      }
    }

    initDevices();

    const handleDeviceChange = () => {
      if (!cancelled) {
        getDevices().catch((error) => {
          console.error('Failed to refresh devices:', error);
        });
      }
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);

    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [getDevices]);

  useEffect(() => {
    const video = videoRef.current;
    const cv = canvasRef.current;
    const ctx = cv.getContext('2d');
    const timer = timerRef.current;
    let cancelled = false;
    let pendingFrame = null;

    function cancelScheduledFrame() {
      if (!pendingFrame) return;
      if (pendingFrame.type === 'rvfc' && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(pendingFrame.id);
      } else if (pendingFrame.type === 'raf') {
        cancelAnimationFrame(pendingFrame.id);
      }
      pendingFrame = null;
    }

    function syncSourceResolution() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw && vh) {
        const resolution = `${vw}x${vh}`;
        if (sourceResolutionRef.current !== resolution) {
          sourceResolutionRef.current = resolution;
          setSourceResolution(resolution);
        }
      }
    }

    // ---------- 每帧绘制：视频 + 计时器 ----------
    function draw() {
      if (cancelled) return;
      pendingFrame = null;

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) {
        return;
      }

      syncSourceResolution();

      const { ratio, offset } = cropRef.current;

      // 计算要从源画面里取多大的一块 (sw × sh)
      let sw = vw;
      let sh = vh;
      if (ratio) {
        if (vw / vh > ratio) {
          sw = Math.min(vw, Math.max(1, Math.round(vh * ratio))); // 源更宽：裁左右
        } else {
          sh = Math.min(vh, Math.max(1, Math.round(vw / ratio))); // 源更高：裁上下
        }
      }
      // offset: -1 贴最左/最上，0 居中，1 贴最右/最下
      const sx = Math.round(((vw - sw) / 2) * (1 + offset));
      const sy = Math.round(((vh - sh) / 2) * (1 + offset));

      const w = sw;
      const h = sh;
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }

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
      ctx.textBaseline = 'middle';
      ctx.lineWidth = fontSize / 12;
      ctx.strokeStyle = 'rgba(0,0,0,.8)';
      ctx.fillStyle =
        timer.state === 'ready' ? '#2ecc71' : timer.state === 'holding' ? '#e74c3c' : '#fff';
      const text = fmt(t);

      const metrics = ctx.measureText(text);
      const strokePad = Math.ceil(ctx.lineWidth / 2);
      const margin = Math.max(6, Math.round(h * 0.015));
      const pad = strokePad + margin;
      const leftExtent = (metrics.actualBoundingBoxLeft ?? metrics.width / 2) + pad;
      const rightExtent = (metrics.actualBoundingBoxRight ?? metrics.width / 2) + pad;
      const topExtent = (metrics.actualBoundingBoxAscent ?? fontSize * 0.5) + pad;
      const bottomExtent = (metrics.actualBoundingBoxDescent ?? fontSize * 0.5) + pad;

      const minX = Math.min(w / 2, leftExtent);
      const maxX = Math.max(w / 2, w - rightExtent);
      const minY = Math.min(h / 2, topExtent);
      const maxY = Math.max(h / 2, h - bottomExtent);

      const cx = Math.min(maxX, Math.max(minX, timerPosRef.current.x * w));
      const cy = Math.min(maxY, Math.max(minY, timerPosRef.current.y * h));

      timerBoundsRef.current = {
        cx,
        cy,
        left: cx - leftExtent,
        right: cx + rightExtent,
        top: cy - topExtent,
        bottom: cy + bottomExtent,
        minX,
        maxX,
        minY,
        maxY,
        width: w,
        height: h,
      };

      ctx.strokeText(text, cx, cy);
      ctx.fillText(text, cx, cy);

      if (typeof video.requestVideoFrameCallback === 'function') {
        pendingFrame = { type: 'rvfc', id: video.requestVideoFrameCallback(draw) };
      } else {
        pendingFrame = { type: 'raf', id: requestAnimationFrame(draw) };
      }
    }

    function handleVideoReady() {
      if (cancelled) return;
      syncSourceResolution();
      cancelScheduledFrame();
      draw();
    }

    video.addEventListener('loadedmetadata', handleVideoReady);
    video.addEventListener('loadeddata', handleVideoReady);
    video.addEventListener('playing', handleVideoReady);
    video.addEventListener('resize', handleVideoReady);

    // ---------- 魔方计时器：空格 ----------
    // 按住 0.3s 变绿(ready)，松开开始；运行中再按一下停止
    function onKeyDown(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.repeat) {
        if (e.code === 'Space') e.preventDefault();
        return;
      }

      const tagName = e.target?.tagName;
      const isFormElement = tagName === 'INPUT' || tagName === 'SELECT' || tagName === 'TEXTAREA';

      if (timer.state === 'running') {
        e.preventDefault();
        timer.elapsed = performance.now() - timer.startTime;
        timer.state = 'idle';
        setScramble(genScramble(eventRef.current));
      } else if (e.code === 'Space' && timer.state === 'idle') {
        e.preventDefault(); // 防止空格触发按钮点击/页面滚动
        timer.state = 'holding';
        timer.holdTimeout = setTimeout(() => {
          timer.state = 'ready';
        }, 300);
      } else if (e.code === 'ArrowRight' && timer.state === 'idle' && !isFormElement) {
        e.preventDefault();
        setScramble(genScramble(eventRef.current));
      } else if (e.code === 'KeyR' && timer.state === 'idle' && !isFormElement) {
        e.preventDefault();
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

    function onWindowBlur() {
      clearTimeout(timer.holdTimeout);
      if (timer.state === 'holding' || timer.state === 'ready') {
        timer.state = 'idle';
      }
    }

    addEventListener('keydown', onKeyDown);
    addEventListener('keyup', onKeyUp);
    addEventListener('blur', onWindowBlur);

    if (video.readyState >= 2) {
      handleVideoReady();
    }

    return () => {
      cancelled = true;
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onWindowBlur);
      video.removeEventListener('loadedmetadata', handleVideoReady);
      video.removeEventListener('loadeddata', handleVideoReady);
      video.removeEventListener('playing', handleVideoReady);
      video.removeEventListener('resize', handleVideoReady);
      clearTimeout(timer.holdTimeout);
      cancelScheduledFrame();
      if (recorderRef.current?.state === 'recording') {
        recorderRef.current.stop();
      }
      videoStreamRef.current?.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
      audioStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioStreamRef.current = null;
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!selectedCamera) {
      videoStreamRef.current?.getTracks().forEach((track) => track.stop());
      videoStreamRef.current = null;
      if (video) {
        video.srcObject = null;
      }
      sourceResolutionRef.current = '';
      return;
    }

    let cancelled = false;
    const switchId = ++cameraSwitchRef.current;
    const isStale = () => cancelled || switchId !== cameraSwitchRef.current;

    async function switchCamera() {
      try {
        const nextStream = await openCameraStream(selectedCamera, isStale);
        if (!nextStream) return;

        if (isStale()) {
          nextStream.getTracks().forEach((track) => track.stop());
          return;
        }

        const prevStream = videoStreamRef.current;
        videoStreamRef.current = nextStream;
        sourceResolutionRef.current = '';
        setSourceResolution('');

        if (video) {
          video.srcObject = nextStream;
          await video.play();
        }

        prevStream?.getTracks().forEach((track) => track.stop());
      } catch (error) {
        if (!isStale()) {
          console.error('Camera start/switch failed:', error);
        }
      }
    }

    switchCamera();

    return () => {
      cancelled = true;
    };
  }, [selectedCamera]);

  useEffect(() => {
    if (!selectedMicrophone) {
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
      return;
    }

    let cancelled = false;
    const switchId = ++microphoneSwitchRef.current;

    async function switchMicrophone() {
      try {
        const nextAudioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: selectedMicrophone },
          },
          video: false,
        });

        if (cancelled || switchId !== microphoneSwitchRef.current) {
          nextAudioStream.getTracks().forEach((track) => track.stop());
          return;
        }

        const prevAudioStream = audioStreamRef.current;
        audioStreamRef.current = nextAudioStream;
        prevAudioStream?.getTracks().forEach((track) => track.stop());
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

  useEffect(() => {
    eventRef.current = event;
  }, [event]);

  function getCanvasPoint(e) {
    const cv = canvasRef.current;
    if (!cv || !cv.width || !cv.height) return null;
    const rect = cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((e.clientX - rect.left) / rect.width) * cv.width,
      y: ((e.clientY - rect.top) / rect.height) * cv.height,
    };
  }

  function isPointInTimer(point, bounds) {
    if (!point || !bounds) return false;
    const hitPad = Math.max(12, Math.round(bounds.height * 0.02));
    return (
      point.x >= bounds.left - hitPad &&
      point.x <= bounds.right + hitPad &&
      point.y >= bounds.top - hitPad &&
      point.y <= bounds.bottom + hitPad
    );
  }

  function handleCanvasPointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const point = getCanvasPoint(e);
    const bounds = timerBoundsRef.current;
    if (!isPointInTimer(point, bounds)) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      dx: bounds.cx - point.x,
      dy: bounds.cy - point.y,
    };
    setTimerDragging(true);
  }

  function handleCanvasPointerMove(e) {
    const point = getCanvasPoint(e);
    const bounds = timerBoundsRef.current;
    const drag = dragRef.current;

    if (drag && drag.pointerId === e.pointerId && point && bounds) {
      const nextCx = Math.min(bounds.maxX, Math.max(bounds.minX, point.x + drag.dx));
      const nextCy = Math.min(bounds.maxY, Math.max(bounds.minY, point.y + drag.dy));
      timerPosRef.current = {
        x: nextCx / bounds.width,
        y: nextCy / bounds.height,
      };
      return;
    }

    const hovering = isPointInTimer(point, bounds);
    setTimerHover((prev) => (prev === hovering ? prev : hovering));
  }

  function handleCanvasPointerUp(e) {
    if (dragRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragRef.current = null;
      setTimerDragging(false);
    }
  }

  function handleCanvasPointerLeave() {
    if (!dragRef.current) {
      setTimerHover(false);
    }
  }

  function handleCanvasDoubleClick(e) {
    const point = getCanvasPoint(e);
    if (isPointInTimer(point, timerBoundsRef.current)) {
      timerPosRef.current = { ...DEFAULT_TIMER_POS };
    }
  }

  // ---------- 录制 ----------
  function toggleRecording(e) {
    e.currentTarget.blur();

    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas || !canvas.width || !canvas.height) {
      alert('Camera is not ready yet.');
      return;
    }

    const out = canvas.captureStream(30);
    // Clone audio tracks so stopping the recording does not stop the live mic stream.
    const audioTracks = (audioStreamRef.current?.getAudioTracks() ?? []).map((t) => t.clone());
    audioTracks.forEach((t) => out.addTrack(t));

    // 优先选择 Resolve 兼容性更好的编码组合
    const mimeCandidates = audioTracks.length
      ? [
          'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', // H.264 + AAC
          'video/mp4;codecs="avc1,mp4a.40.2"',       // H.264 + AAC
          'video/webm;codecs="vp9,opus"',            // VP9 + Opus
          'video/webm;codecs="vp8,opus"',            // VP8 + Opus
          'video/webm',
        ]
      : [
          'video/mp4;codecs="avc1.42E01E"',
          'video/mp4',
          'video/webm;codecs="vp9"',
          'video/webm;codecs="vp8"',
          'video/webm',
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
      ...(audioTracks.length ? { audioBitsPerSecond: 128_000 } : {}),
    });

    const chunks = [];

    recorder.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };

    recorder.onerror = (ev) => {
      console.error('MediaRecorder error:', ev.error);
      out.getTracks().forEach((t) => t.stop());
      recorderRef.current = null;
      setRecording(false);
    };

    recorder.onstop = () => {
      const actualMime = recorder.mimeType || mime;
      const blob = new Blob(chunks, { type: actualMime });

      const a = document.createElement('a');
      const date = new Date().toISOString().slice(0, 10);

      a.href = URL.createObjectURL(blob);

      const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
      a.download = `${event}_${date}.${ext}`;

      a.click();

      setTimeout(() => URL.revokeObjectURL(a.href), 1000);

      out.getTracks().forEach((t) => t.stop());
      recorderRef.current = null;
      setRecording(false);
    };

    recorder.start();
    recorderRef.current = recorder;
    setRecording(true);
  }

  return (
    <div className="app">
      <header className="above surface-card">
        {!recording && (
          <label className="field">
            <span className="field-label">Event</span>
            <select
              className="md-select"
              value={event}
              onChange={(e) => {
                const nextEvent = e.target.value;
                setEvent(nextEvent);
                setScramble(genScramble(nextEvent));
                e.currentTarget.blur();
              }}
            >
              {EVENTS.map((c) => (
                <option key={c.label} value={c.value}>{c.label}</option>
              ))}
            </select>
          </label>
        )}
        <div className="scramble">
          {scramble}
        </div>
      </header>

      <video ref={videoRef} autoPlay playsInline muted className="source-video" />
      <main className="stage">
        <canvas
          ref={canvasRef}
          className={timerDragging ? 'timer-dragging' : timerHover ? 'timer-hover' : ''}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          onPointerLeave={handleCanvasPointerLeave}
          onDoubleClick={handleCanvasDoubleClick}
        />
      </main>

      <section className={`below ${recording ? 'below-recording' : 'surface-card'}`}>
        {!recording && (
          <div className="controls">
            <label className="field">
              <span className="field-label">Crop</span>
              <select
                className="md-select"
                value={cropIdx}
                onChange={(e) => {
                  setCropIdx(Number(e.target.value));
                  e.currentTarget.blur();
                }}
              >
                {CROPS.map((c, i) => (
                  <option key={c.label} value={i}>{c.label}</option>
                ))}
              </select>
            </label>

            <label className="field field-slider">
              <span className="field-label">Position</span>
              <input
                className="md-slider"
                type="range"
                min="-1"
                max="1"
                step="0.01"
                disabled={CROPS[cropIdx].ratio === null}
                value={offset}
                onChange={(e) => setOffset(Number(e.target.value))}
                onPointerUp={(e) => e.currentTarget.blur()}
              />
            </label>

            <label className="switch-label">
              <span className="field-label">Mirror</span>
              <input
                className="md-switch"
                type="checkbox"
                checked={flipHorizontal}
                onChange={(e) => {
                  setFlipHorizontal(e.target.checked);
                  e.currentTarget.blur();
                }}
              />
            </label>
          </div>
        )}

        <button onClick={toggleRecording} className={`rec-btn ${recording ? 'on-rec' : ''}`}>
          <span className="rec-indicator" aria-hidden="true" />
          <span>{recording ? 'Stop' : 'Record'}</span>
        </button>
      </section>

      {!recording && (
        <footer className="device-settings surface-card-low">
          {selectedCamera && sourceResolution && (
            <span className="status-chip">
              <span className="status-dot" aria-hidden="true" />
              Source: {sourceResolution}
            </span>
          )}
          <label className="field">
            <span className="field-label">Camera</span>
            <select
              className="md-select md-select-device"
              value={selectedCamera}
              onChange={(e) => {
                setSelectedCamera(e.target.value);
                e.currentTarget.blur();
              }}
            >
              {cameras.map((camera, index) => (
                <option key={camera.deviceId} value={camera.deviceId}>
                  {camera.label || `Camera ${index + 1}`}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field-label">Microphone</span>
            <select
              className="md-select md-select-device"
              value={selectedMicrophone}
              onChange={(e) => {
                setSelectedMicrophone(e.target.value);
                e.currentTarget.blur();
              }}
            >
              {microphones.map((mic, index) => (
                <option key={mic.deviceId} value={mic.deviceId}>
                  {mic.label || `Microphone ${index + 1}`}
                </option>
              ))}
            </select>
          </label>

          <span className="shortcuts-hint">
            Hold Space · → Next · R Reset · Drag Timer (2× Reset)
          </span>
        </footer>
      )}
    </div>
  );
}

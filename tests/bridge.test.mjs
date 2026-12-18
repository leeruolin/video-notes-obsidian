import assert from "node:assert/strict";
import vm from "node:vm";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let bridgeScript;
let linkHandlerScript;

before(async () => {
	const bridge = await importTs("src/bridge.ts");
	bridgeScript = bridge.VIDEO_BRIDGE_SCRIPT;
	linkHandlerScript = bridge.LINK_HANDLER_SCRIPT;
});

function makeVideo(options = {}) {
	const video = {
		paused: true,
		ended: false,
		currentTime: 0,
		duration: 120,
		playbackRate: 1,
		readyState: 4,
		muted: false,
		volume: 1,
		width: 640,
		height: 360,
		left: 0,
		top: 0,
		style: { display: "block", visibility: "visible" },
		_playCalls: 0,
		_pauseCalls: 0,
		getBoundingClientRect() {
			return {
				x: this.left,
				y: this.top,
				left: this.left,
				top: this.top,
				width: this.width,
				height: this.height,
				right: this.left + this.width,
				bottom: this.top + this.height,
			};
		},
		play() {
			this._playCalls += 1;
			this.paused = false;
			return Promise.resolve();
		},
		pause() {
			this._pauseCalls += 1;
			this.paused = true;
		},
		...options,
	};
	return video;
}

function makeContext(videos, options = {}) {
	const listeners = [];
	const doc = {
		title: options.title ?? "测试视频页面",
		querySelectorAll(selector) {
			if (selector === "video") return videos;
			if (selector === "iframe") return options.frames ?? [];
			if (selector === "*") return options.elements ?? [];
			if (options.queryMap && selector in options.queryMap) return options.queryMap[selector];
			return [];
		},
		addEventListener(type, listener) {
			listeners.push({ type, listener });
		},
	};
	const sandbox = {
		document: doc,
		location: { href: options.url ?? "https://example.com/watch?v=1" },
		getComputedStyle: (video) => video.style,
		URL,
		console,
		listeners,
		innerWidth: options.viewport?.width,
		innerHeight: options.viewport?.height,
	};
	if (options.state) sandbox.__INITIAL_STATE__ = options.state;
	sandbox.window = sandbox;
	const context = vm.createContext(sandbox);
	vm.runInContext(bridgeScript, context);
	return context;
}

function bridgeOf(context) {
	return context.window.__videoNotesObsidianBridgeV1;
}

describe("VIDEO_BRIDGE_SCRIPT", () => {
	test("installs an idempotent bridge on window", () => {
		const context = makeContext([]);
		const first = bridgeOf(context);
		assert.equal(first.version, 1);
		assert.equal(typeof first.dispatch, "function");
		vm.runInContext(bridgeScript, context);
		assert.equal(bridgeOf(context), first);
	});

	test("reports a missing video without throwing", () => {
		const context = makeContext([], { title: "空白页", url: "https://example.com/empty" });
		const result = bridgeOf(context).dispatch("info", []);
		assert.equal(result.found, false);
		assert.equal(result.title, "空白页");
		assert.equal(result.url, "https://example.com/empty");
	});

	test("returns details for the visible video and prefers the largest one", () => {
		const small = makeVideo({ currentTime: 1, width: 640, height: 360 });
		const large = makeVideo({ currentTime: 42.5, width: 1280, height: 720, paused: false });
		const context = makeContext([small, large]);
		const info = bridgeOf(context).dispatch("info", []);
		assert.equal(info.found, true);
		assert.equal(info.currentTime, 42.5);
		assert.equal(info.duration, 120);
		assert.equal(info.paused, false);
		assert.equal(info.ended, false);
		assert.equal(info.playbackRate, 1);
		assert.equal(info.readyState, 4);
		assert.equal(info.visible, true);
		assert.equal(info.title, "测试视频页面");
	});

	test("a visible small video beats a hidden large video", () => {
		const hidden = makeVideo({ width: 1920, height: 1080, style: { display: "none", visibility: "visible" } });
		const visible = makeVideo({ currentTime: 7, width: 320, height: 180 });
		const context = makeContext([hidden, visible]);
		assert.equal(bridgeOf(context).dispatch("info", []).currentTime, 7);
	});

	test("ignores tiny videos when a real player is present", () => {
		const tiny = makeVideo({ currentTime: 3, width: 1, height: 1 });
		const real = makeVideo({ currentTime: 4, width: 640, height: 360 });
		const context = makeContext([tiny, real]);
		assert.equal(bridgeOf(context).dispatch("info", []).currentTime, 4);
	});

	test("finds videos inside same-origin iframes", () => {
		const inside = makeVideo({ currentTime: 33, width: 640, height: 360 });
		const frame = { contentDocument: { querySelectorAll: (selector) => (selector === "video" ? [inside] : []) } };
		const context = makeContext([], { frames: [frame] });
		const info = bridgeOf(context).dispatch("info", []);
		assert.equal(info.found, true);
		assert.equal(info.currentTime, 33);
	});

	test("finds videos inside open shadow roots when the light DOM has none", () => {
		const inside = makeVideo({ currentTime: 21, width: 640, height: 360 });
		const element = { shadowRoot: { querySelectorAll: (selector) => (selector === "video" ? [inside] : []) } };
		const context = makeContext([], { elements: [element] });
		assert.equal(bridgeOf(context).dispatch("info", []).currentTime, 21);
	});

	test("seek clamps to [0, duration - 0.05]", () => {
		const video = makeVideo({ duration: 100 });
		const context = makeContext([video]);
		const bridge = bridgeOf(context);
		assert.equal(bridge.dispatch("seek", [25]).currentTime, 25);
		assert.equal(bridge.dispatch("seek", [999]).currentTime, 99.95);
		assert.equal(bridge.dispatch("seek", [-10]).currentTime, 0);
		assert.equal(bridge.dispatch("seek", ["not a number"]).currentTime, 0);
	});

	test("seekBy moves forwards and backwards, clamping at the edges", () => {
		const video = makeVideo({ duration: 100, currentTime: 30 });
		const bridge = bridgeOf(makeContext([video]));
		assert.equal(bridge.dispatch("seekBy", [15]).currentTime, 45);
		assert.equal(bridge.dispatch("seekBy", [-20]).currentTime, 25);
		assert.equal(bridge.dispatch("seekBy", [-1000]).currentTime, 0);
		assert.equal(bridge.dispatch("seekBy", [1000]).currentTime, 99.95);
		assert.equal(bridge.dispatch("seekBy", ["x"]).currentTime, 99.95);
	});

	test("setRate clamps to 0.25–4 and ignores invalid input", () => {
		const video = makeVideo();
		const bridge = bridgeOf(makeContext([video]));
		assert.equal(bridge.dispatch("setRate", [1.5]).playbackRate, 1.5);
		assert.equal(bridge.dispatch("setRate", [10]).playbackRate, 4);
		assert.equal(bridge.dispatch("setRate", [0.01]).playbackRate, 0.25);
		assert.equal(bridge.dispatch("setRate", ["abc"]).playbackRate, 0.25);
	});

	test("toggle awaits play() and resolves the resulting state", async () => {
		const video = makeVideo({ paused: true });
		const bridge = bridgeOf(makeContext([video]));
		const playing = await bridge.dispatch("toggle", []);
		assert.equal(video._playCalls, 1);
		assert.equal(playing.paused, false);
		const paused = await bridge.dispatch("toggle", []);
		assert.equal(video._pauseCalls, 1);
		assert.equal(paused.paused, true);
	});

	test("toggle restarts an ended video from zero", async () => {
		const video = makeVideo({ paused: true, ended: true, currentTime: 120 });
		const bridge = bridgeOf(makeContext([video]));
		const result = await bridge.dispatch("toggle", []);
		assert.equal(video._playCalls, 1);
		assert.equal(video.currentTime, 0);
		assert.equal(result.paused, false);
	});

	test("unknown actions and missing args degrade gracefully", () => {
		const context = makeContext([makeVideo()]);
		const bridge = bridgeOf(context);
		assert.equal(bridge.dispatch("does-not-exist", []).found, true);
		assert.equal(bridge.dispatch("seek", null).found, true);
	});

	test("reports zero duration for live/infinite streams", () => {
		const video = makeVideo({ duration: Infinity, currentTime: 15 });
		const bridge = bridgeOf(makeContext([video]));
		const info = bridge.dispatch("info", []);
		assert.equal(info.duration, 0);
		assert.equal(bridge.dispatch("seek", [500]).currentTime, 500);
	});

	test("captureTarget scrolls the video into view and returns a viewport-clamped rect", () => {
		const video = makeVideo({ currentTime: 12.5, left: 50, top: 80, width: 640, height: 360 });
		let scrollArgs = null;
		video.scrollIntoView = (args) => {
			scrollArgs = args;
		};
		const bridge = bridgeOf(makeContext([video], { viewport: { width: 400, height: 300 } }));
		const target = bridge.dispatch("captureTarget", []);
		assert.equal(scrollArgs.block, "center");
		assert.equal(scrollArgs.inline, "nearest");
		assert.equal(target.found, true);
		assert.equal(target.captureTime, 12.5);
		assert.deepEqual(JSON.parse(JSON.stringify(target.captureRect)), {
			x: 50,
			y: 80,
			width: 350,
			height: 220,
		});
	});

	test("captureTarget returns no rect when the video is missing or off screen", () => {
		const empty = bridgeOf(makeContext([], { viewport: { width: 400, height: 300 } }));
		const noVideo = empty.dispatch("captureTarget", []);
		assert.equal(noVideo.found, false);
		assert.equal(noVideo.captureRect, null);

		const offscreen = bridgeOf(
			makeContext([makeVideo({ left: 500, top: 400, width: 640, height: 360 })], {
				viewport: { width: 400, height: 300 },
			}),
		).dispatch("captureTarget", []);
		assert.equal(offscreen.found, true);
		assert.equal(offscreen.captureRect, null);
	});
});

describe("LINK_HANDLER_SCRIPT", () => {
	function setup() {
		const handlers = [];
		const sandbox = {
			document: {
				title: "x",
				querySelectorAll: () => [],
				addEventListener: (type, listener, capture) => handlers.push({ type, listener, capture }),
			},
			location: { href: "https://example.com" },
			getComputedStyle: () => ({ display: "block", visibility: "visible" }),
		};
		sandbox.window = sandbox;
		const context = vm.createContext(sandbox);
		vm.runInContext(linkHandlerScript, context);
		return { context, handlers };
	}

	test("rewrites target=_blank anchors on left click to stay in the webview", () => {
		const { handlers } = setup();
		assert.equal(handlers.length, 1);
		assert.equal(handlers[0].type, "click");
		assert.equal(handlers[0].capture, true);
		const anchor = { target: "_BLANK" };
		handlers[0].listener({ button: 0, defaultPrevented: false, target: { closest: () => anchor } });
		assert.equal(anchor.target, "_self");
	});

	test("leaves modified clicks, prevented clicks and normal anchors alone", () => {
		const { handlers } = setup();
		const listener = handlers[0].listener;
		const a = { target: "_blank" };
		listener({ button: 1, defaultPrevented: false, target: { closest: () => a } });
		assert.equal(a.target, "_blank");
		listener({ button: 0, defaultPrevented: true, target: { closest: () => a } });
		assert.equal(a.target, "_blank");
		const b = { target: "_self" };
		listener({ button: 0, defaultPrevented: false, target: { closest: () => b } });
		assert.equal(b.target, "_self");
	});
});

function makeStyledVideo(options = {}) {
	const values = new Map([["opacity", { value: "0.8", priority: "" }]]);
	if (options.opacity !== undefined) values.set("opacity", { value: options.opacity, priority: "" });
	const video = makeVideo({ ...options });
	video.style = {
		display: "block",
		visibility: "visible",
		getPropertyValue(property) {
			return values.get(property)?.value ?? "";
		},
		getPropertyPriority(property) {
			return values.get(property)?.priority ?? "";
		},
		setProperty(property, value, priority) {
			values.set(property, { value, priority: priority ?? "" });
		},
		removeProperty(property) {
			values.delete(property);
		},
	};
	return { video, values };
}

describe("AUDIO-ONLY bridge action", () => {
	test("hides every video with a style fallback and restores the earlier inline opacity", () => {
		const first = makeStyledVideo({ opacity: "0.8" });
		const videos = [first.video];
		const context = makeContext(videos);
		const doc = context.document;
		let styleEl = null;
		let appendCount = 0;
		const fakeStyle = {
			attrs: {},
			textContent: "",
			removed: false,
			setAttribute(name, value) {
				this.attrs[name] = value;
			},
			remove() {
				this.removed = true;
			},
		};
		doc.querySelector = (selector) =>
			selector.includes("data-video-notes-audio-only") && styleEl && !styleEl.removed ? styleEl : null;
		doc.createElement = (tag) => (tag === "style" ? (styleEl = fakeStyle) : {});
		doc.head = {
			appendChild(element) {
				appendCount += 1;
				styleEl = element;
			},
		};
		doc.documentElement = { appendChild() {} };

		const bridge = bridgeOf(context);
		const on = bridge.dispatch("applyAudioOnly", [true]);
		assert.equal(on.found, true);
		assert.equal(on.audioOnly, true);
		assert.equal(first.values.get("opacity").value, "0");
		assert.equal(first.values.get("opacity").priority, "important");
		assert.match(styleEl.textContent, /video \{ opacity: 0 !important; \}/);
		assert.equal(appendCount, 1);

		// Reapplying must not overwrite the saved original opacity.
		bridge.dispatch("applyAudioOnly", [true]);
		assert.equal(first.values.get("opacity").value, "0");
		assert.equal(appendCount, 1);
		const later = makeStyledVideo({ opacity: "0.3" });
		videos.push(later.video);
		bridge.dispatch("applyAudioOnly", [true]);
		assert.equal(later.values.get("opacity").value, "0");
		assert.equal(later.values.get("opacity").priority, "important");

		const off = bridge.dispatch("applyAudioOnly", [false]);
		assert.equal(off.audioOnly, false);
		assert.equal(first.values.get("opacity").value, "0.8");
		assert.equal(first.values.get("opacity").priority, "");
		assert.equal(later.values.get("opacity").value, "0.3");
		assert.equal(styleEl.removed, true);
	});
});

describe("AUDIO CAPTURE bridge actions", () => {
	function installAudioMocks(context, tracks, options = {}) {
		const instances = [];
		class FakeMediaStream {
			constructor(list) {
				this.list = list;
			}
			getAudioTracks() {
				return this.list;
			}
			getTracks() {
				return this.list;
			}
		}
		class FakeMediaRecorder {
			constructor(stream, recorderOptions = {}) {
				this.stream = stream;
				this.mimeType = recorderOptions.mimeType || "audio/webm";
				this.state = "inactive";
				this.listeners = new Map();
				this.slice = 0;
				instances.push(this);
			}
			static isTypeSupported(mime) {
				return mime === "audio/webm;codecs=opus" || mime === "audio/webm";
			}
			addEventListener(type, listener) {
				const current = this.listeners.get(type) ?? [];
				current.push(listener);
				this.listeners.set(type, current);
			}
			start(slice) {
				this.slice = slice;
				this.state = "recording";
				this.ondataavailable?.({ data: new Blob([options.chunk ?? "abc"], { type: this.mimeType }) });
			}
			stop() {
				this.state = "inactive";
				for (const listener of this.listeners.get("stop") ?? []) listener();
			}
		}
		context.Blob = globalThis.Blob;
		context.btoa = (value) => Buffer.from(value, "binary").toString("base64");
		context.MediaStream = FakeMediaStream;
		if (!options.withoutRecorder) context.MediaRecorder = FakeMediaRecorder;
		return { instances, MediaStream: FakeMediaStream };
	}

	function audioContext(options = {}) {
		const track = { stopped: false, stop() { this.stopped = true; } };
		const tracks = options.tracks ?? [track];
		const video = makeVideo({ currentTime: 20, duration: 120 });
		const context = makeContext([video]);
		const mocks = installAudioMocks(context, tracks, options);
		if (options.noCaptureStream) {
			video.captureStream = undefined;
			video.mozCaptureStream = undefined;
		} else {
			video.captureStream = () => new mocks.MediaStream(tracks);
		}
		return { video, context, track, ...mocks };
	}

	test("records the video's audio, reports progress, and returns base64 bytes", async () => {
		const { video, context, track, instances } = audioContext();
		const bridge = bridgeOf(context);
		const started = await bridge.dispatch("startAudioCapture", [true]);
		assert.equal(started.active, true);
		assert.equal(started.state, "recording");
		assert.equal(started.bytes, 3);
		assert.equal(started.paused, false);
		assert.equal(video.currentTime, 0);
		assert.equal(video._playCalls, 1);
		assert.equal(instances.length, 1);
		assert.equal(instances[0].slice, 1000);

		const duplicate = await bridge.dispatch("startAudioCapture", [true]);
		assert.equal(duplicate.active, true);
		assert.equal(instances.length, 1);

		video.currentTime = 6.25;
		const stopped = await bridge.dispatch("stopAudioCapture", []);
		assert.equal(stopped.ok, true);
		assert.equal(stopped.base64, "YWJj");
		assert.equal(stopped.bytes, 3);
		assert.equal(stopped.mime, "audio/webm;codecs=opus");
		assert.equal(stopped.startTime, 0);
		assert.equal(stopped.endTime, 6.25);
		assert.equal(stopped.duration, 120);
		assert.equal(video.paused, true, "stopping the recording should pause the video");
		assert.equal(track.stopped, true);
		assert.equal(bridge.dispatch("audioCaptureStatus", []).active, false);
		assert.match((await bridge.dispatch("stopAudioCapture", [])).error, /没有正在进行的录音/);
	});

	test("reports a useful error when no audio track can be captured", async () => {
		const { context, track } = audioContext();
		context.MediaRecorder = class {
			static isTypeSupported() {
				return true;
			}
		};
		// Rebuild the context so `captureStream()` returns an empty track list.
		const empty = audioContext({ tracks: [] });
		const result = await bridgeOf(empty.context).dispatch("startAudioCapture", [true]);
		assert.equal(result.active, false);
		assert.match(result.error, /没有从视频中获取到音频轨/);
		assert.equal(track.stopped, false);
	});

	test("explains when the page cannot supply a captureStream", async () => {
		const { context } = audioContext({ noCaptureStream: true });
		const result = await bridgeOf(context).dispatch("startAudioCapture", [true]);
		assert.equal(result.active, false);
		assert.match(result.error, /当前页面不允许捕获视频音频/);
	});

	test("explains when MediaRecorder is unavailable", async () => {
		const { context } = audioContext({ withoutRecorder: true });
		const result = await bridgeOf(context).dispatch("startAudioCapture", [true]);
		assert.equal(result.active, false);
		assert.match(result.error, /不支持 MediaRecorder 录音/);
	});
});

describe("LEARNING metadata returned by info", () => {
	test("reads a Bilibili multi-part course title and the current part title from page state", () => {
		const context = makeContext([makeVideo()], {
			url: "https://www.bilibili.com/video/BV1xx411c7mD?p=2",
			title: "线性代数 - 哔哩哔哩",
			state: { videoData: { title: "线性代数", pages: [{ part: "行列式" }, { part: "矩阵" }] } },
		});
		const info = bridgeOf(context).dispatch("info", []);
		assert.equal(info.courseTitle, "线性代数");
		assert.equal(info.contentTitle, "矩阵");
		assert.equal(info.partIndex, 2);
		assert.equal(info.partTotal, 2);
	});

	test("treats a single-part Bilibili video as a whole course, not a P1 item", () => {
		const context = makeContext([makeVideo()], {
			url: "https://www.bilibili.com/video/BV1xx411c7mD",
			title: "课程页",
			state: { videoData: { title: "单集课程", pages: [{ part: "唯一的一集" }] } },
		});
		const info = bridgeOf(context).dispatch("info", []);
		assert.equal(info.courseTitle, "单集课程");
		assert.equal(info.partIndex, 0);
		assert.equal(info.partTotal, 0);
	});

	test("falls back to the active Bilibili episode DOM title when page state is unavailable", () => {
		const mkItem = (href, active, title) => ({
			className: `video-pod__item${active ? " active" : ""}`,
			getAttribute: () => null,
			querySelector(selector) {
				if (selector === "a[href]") return { href };
				if (selector === ".title-txt") return { textContent: title };
				return null;
			},
		});
		const items = [
			mkItem("https://www.bilibili.com/video/BV1xx411c7mD?p=1", false, "第一讲"),
			mkItem("https://www.bilibili.com/video/BV1xx411c7mD?p=2", true, "第二讲"),
		];
		const context = makeContext([makeVideo()], {
			url: "https://www.bilibili.com/video/BV1xx411c7mD?p=2",
			title: "课程页",
			queryMap: { ".video-pod__item": items },
		});
		const info = bridgeOf(context).dispatch("info", []);
		assert.equal(info.contentTitle, "第二讲");
		assert.equal(info.partIndex, 2);
		assert.equal(info.partTotal, 2);
	});

	test("ordinary sites keep their page title and have no part metadata", () => {
		const context = makeContext([makeVideo()], { title: "普通视频网站" });
		const info = bridgeOf(context).dispatch("info", []);
		assert.equal(info.courseTitle, "普通视频网站");
		assert.equal(info.contentTitle, "普通视频网站");
		assert.equal(info.partIndex, 0);
		assert.equal(info.partTotal, 0);
	});
});

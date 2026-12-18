/**
 * Small, self-contained scripts executed inside the guest webview. They are
 * plain JavaScript on purpose: Obsidian's renderer runs them with
 * webContents.executeJavaScript(), and the page receives no Node.js access.
 */
export const VIDEO_BRIDGE_SCRIPT = String.raw`
(() => {
	const KEY = "__videoNotesObsidianBridgeV1";
	try {
		if (window[KEY] && typeof window[KEY].dispatch === "function") return true;
	} catch (_) {}

	const collectVideos = (root, depth) => {
		const found = [];
		try { found.push(...root.querySelectorAll("video")); } catch (_) {}
		if (depth >= 2) return found;
		try {
			const frames = root.querySelectorAll("iframe");
			for (const frame of frames) {
				try {
					const doc = frame.contentDocument;
					if (doc) found.push(...collectVideos(doc, depth + 1));
				} catch (_) {}
			}
		} catch (_) {}
		return found;
	};

	const allVideos = () => {
		let videos = collectVideos(document, 0);
		if (!videos.length) {
			// Some modern players render their <video> inside an open shadow root.
			try {
				for (const element of document.querySelectorAll("*")) {
					if (element.shadowRoot) {
						videos.push(...element.shadowRoot.querySelectorAll("video"));
					}
				}
			} catch (_) {}
		}
		return Array.from(new Set(videos));
	};

	const pickVideo = () => {
		let best = null;
		let bestScore = -Infinity;
		for (const video of allVideos()) {
			let rect = { width: 0, height: 0 };
			let style = null;
			try { rect = video.getBoundingClientRect(); } catch (_) {}
			try { style = window.getComputedStyle(video); } catch (_) {}
			const visible = rect.width >= 40 && rect.height >= 20
				&& (!style || (style.display !== "none" && style.visibility !== "hidden"));
			const playing = !video.paused && !video.ended && video.readyState >= 2;
			const area = Math.max(0, rect.width * rect.height);
			const score = (visible ? 1e12 : 0) + area + (playing ? 1e3 : 0) + (video.readyState || 0);
			if (score > bestScore) {
				best = video;
				bestScore = score;
			}
		}
		return best;
	};

	const clampTarget = (video, seconds) => {
		const value = Number(seconds);
		const target = Number.isFinite(value) ? Math.max(0, value) : 0;
		const duration = Number(video.duration);
		if (Number.isFinite(duration) && duration > 0) {
			return Math.min(target, Math.max(0, duration - 0.05));
		}
		return target;
	};

	const learningText = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
	const biliPageNumber = () => {
		try {
			const url = new URL(location.href);
			const host = url.hostname.replace(/^www\.|^m\./, "").toLowerCase();
			if (host !== "bilibili.com" || !/^\/video\/(BV[0-9A-Za-z]+|av\d+)/i.test(url.pathname)) return 0;
			const page = Number.parseInt(url.searchParams.get("p") || "1", 10);
			return Number.isFinite(page) && page > 0 ? page : 1;
		} catch (_) {
			return 0;
		}
	};
	const biliLearningMeta = (pageNumber) => {
		const out = { partIndex: pageNumber, partTotal: 1 };
		try {
			const state = window.__INITIAL_STATE__;
			const videoData = state && state.videoData;
			const pages = videoData && Array.isArray(videoData.pages) ? videoData.pages : null;
			if (videoData && typeof videoData.title === "string") {
				const title = learningText(videoData.title);
				if (title) out.courseTitle = title;
			}
			if (pages && pages.length > 0) {
				out.partTotal = pages.length;
				const index = Math.min(Math.max(pageNumber, 1), pages.length) - 1;
				const partTitle = learningText(pages[index] && pages[index].part);
				if (partTitle) out.contentTitle = partTitle;
				out.partIndex = index + 1;
			}
		} catch (_) {}
		try {
			const items = Array.from(document.querySelectorAll(".video-pod__item"));
			if (items.length > 0) {
				let currentId = "";
				try {
					const match = new URL(location.href).pathname.match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
					currentId = match ? match[1].toLowerCase() : "";
				} catch (_) {}
				let sameVideo = items.length > 1;
				if (sameVideo && currentId) {
					for (const item of items) {
						try {
							const anchor = item.querySelector && item.querySelector("a[href]");
							const href = anchor && anchor.href ? String(anchor.href).toLowerCase() : "";
							if (href && href.indexOf(currentId) === -1) {
								sameVideo = false;
								break;
							}
						} catch (_) {}
					}
				}
				if (sameVideo) {
					let activeIndex = -1;
					for (let i = 0; i < items.length; i += 1) {
						let className = "";
						try { className = " " + String(items[i].className || "") + " "; } catch (_) {}
						let current = "";
						try { current = String(items[i].getAttribute("aria-current") || ""); } catch (_) {}
						if (className.indexOf(" active ") > -1 || className.indexOf(" is-active ") > -1 || current === "true") {
							activeIndex = i;
							break;
						}
					}
					const targetIndex = (out.partTotal > 1 && pageNumber >= 1 && pageNumber <= items.length) ? pageNumber - 1 : activeIndex;
					const item = targetIndex >= 0 ? items[targetIndex] : null;
					let title = "";
					try {
						const titleEl = item && item.querySelector ? item.querySelector(".title-txt") : null;
						title = learningText(titleEl ? titleEl.textContent : "");
					} catch (_) {}
					if (!out.contentTitle && title) out.contentTitle = title;
					if (title && targetIndex >= 0) {
						out.partTotal = Math.max(out.partTotal || 0, items.length);
						out.partIndex = targetIndex + 1;
					}
				}
			}
		} catch (_) {}
		if (!out.partTotal || out.partTotal <= 1) {
			out.partIndex = 0;
			out.partTotal = 0;
		}
		return out;
	};
	const learningMeta = (fallbackTitle) => {
		const fallback = learningText(fallbackTitle || document.title || "");
		const out = { courseTitle: fallback, contentTitle: fallback, partIndex: 0, partTotal: 0 };
		const pageNumber = biliPageNumber();
		if (!pageNumber) return out;
		try {
			const meta = biliLearningMeta(pageNumber);
			if (meta.courseTitle) out.courseTitle = meta.courseTitle;
			out.contentTitle = meta.contentTitle || out.courseTitle;
			out.partIndex = meta.partIndex || 0;
			out.partTotal = meta.partTotal || 0;
		} catch (_) {}
		return out;
	};

	const info = () => {
		const video = pickVideo();
		if (!video) {
			return {
				found: false,
				url: location.href,
				title: document.title || "",
			};
		}
		const duration = Number(video.duration);
		const currentTime = Number(video.currentTime);
		const playbackRate = Number(video.playbackRate);
		let visible = true;
		try {
			const rect = video.getBoundingClientRect();
			visible = rect.width >= 40 && rect.height >= 20;
		} catch (_) {}
		const meta = learningMeta(document.title || "");
		return {
			found: true,
			paused: Boolean(video.paused),
			ended: Boolean(video.ended),
			currentTime: Number.isFinite(currentTime) ? currentTime : 0,
			duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
			playbackRate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
			readyState: Number(video.readyState) || 0,
			muted: Boolean(video.muted),
			volume: Number(video.volume) || 0,
			visible,
			url: location.href,
			title: document.title || "",
			courseTitle: meta.courseTitle,
			contentTitle: meta.contentTitle,
			partIndex: meta.partIndex,
			partTotal: meta.partTotal,
		};
	};

	let audioCapture = null;
	const audioOnlyPreviousOpacity = new WeakMap();

	const applyAudioOnly = (enabled) => {
		const on = enabled === true;
		let style = null;
		try {
			style = document.querySelector('style[data-video-notes-audio-only="true"]');
		} catch (_) {}
		if (on) {
			if (!style) {
				try {
					style = document.createElement("style");
					style.setAttribute("data-video-notes-audio-only", "true");
					style.textContent = "video { opacity: 0 !important; }";
					(document.head || document.documentElement).appendChild(style);
				} catch (_) {}
			}
			// Inline opacity is a fallback for pages with a strict style-src CSP
			// and for video elements inside an open shadow root.
			for (const video of allVideos()) {
				try {
					if (!audioOnlyPreviousOpacity.has(video)) {
						audioOnlyPreviousOpacity.set(video, {
							value: video.style.getPropertyValue("opacity"),
							priority: video.style.getPropertyPriority("opacity"),
						});
						video.style.setProperty("opacity", "0", "important");
					}
				} catch (_) {}
			}
		} else {
			if (style) {
				try { style.remove(); } catch (_) {}
			}
			for (const video of allVideos()) {
				try {
					const previous = audioOnlyPreviousOpacity.get(video);
					if (previous) {
						if (previous.value) video.style.setProperty("opacity", previous.value, previous.priority || "");
						else video.style.removeProperty("opacity");
						audioOnlyPreviousOpacity.delete(video);
					}
				} catch (_) {}
			}
		}
		return Object.assign(info(), { audioOnly: on });
	};

	const captureAudioMime = () => {
		if (typeof MediaRecorder === "undefined") return "";
		const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
		try {
			for (const mime of candidates) {
				if (MediaRecorder.isTypeSupported(mime)) return mime;
			}
		} catch (_) {}
		return "";
	};

	const audioCaptureStatus = () => {
		const capture = audioCapture;
		if (!capture) {
			return {
				active: false,
				seconds: 0,
				duration: 0,
				ended: false,
				paused: true,
				bytes: 0,
				state: "inactive",
				error: "",
			};
		}
		const seconds = Number(capture.video.currentTime) || 0;
		const duration = Number(capture.video.duration) || 0;
		let bytes = 0;
		for (const chunk of capture.chunks) bytes += chunk.size || 0;
		return {
			active: true,
			seconds,
			duration,
			ended: Boolean(capture.video.ended),
			paused: Boolean(capture.video.paused),
			bytes,
			state: capture.recorder.state,
			error: capture.error || "",
		};
	};

	const actions = {
		info,

		// Scroll the playing video into view and report the part visible in the
		// guest viewport. The host uses that rectangle with webview.capturePage().
		captureTarget() {
			const video = pickVideo();
			const result = info();
			if (!video) return Object.assign(result, { captureRect: null, captureTime: 0 });
			try {
				if (typeof video.scrollIntoView === "function") {
					video.scrollIntoView({ block: "center", inline: "nearest" });
				}
			} catch (_) {}

			let rect;
			try { rect = video.getBoundingClientRect(); } catch (_) { rect = null; }
			if (!rect) return Object.assign(result, { captureRect: null, captureTime: 0 });
			const rectLeft = Number(rect.left) || 0;
			const rectTop = Number(rect.top) || 0;
			const rectWidth = Number(rect.width) || 0;
			const rectHeight = Number(rect.height) || 0;
			const viewportWidth = Number(window.innerWidth);
			const viewportHeight = Number(window.innerHeight);
			const left = Math.max(0, rectLeft);
			const top = Math.max(0, rectTop);
			const right = viewportWidth > 0 ? Math.min(rectLeft + rectWidth, viewportWidth) : rectLeft + rectWidth;
			const bottom = viewportHeight > 0 ? Math.min(rectTop + rectHeight, viewportHeight) : rectTop + rectHeight;
			const width = Math.max(0, right - left);
			const height = Math.max(0, bottom - top);
			const captureRect = width >= 2 && height >= 2 ? { x: left, y: top, width, height } : null;
			const currentTime = Number(video.currentTime);
			return Object.assign(result, {
				captureRect,
				captureTime: Number.isFinite(currentTime) ? currentTime : 0,
			});
		},

		toggle() {
			const video = pickVideo();
			if (!video) return info();
			if (video.paused || video.ended) {
				if (video.ended) {
					try { video.currentTime = 0; } catch (_) {}
				}
				try {
					const promise = video.play();
					if (promise && typeof promise.then === "function") {
						return promise.then(info, info);
					}
				} catch (_) {}
			} else {
				try { video.pause(); } catch (_) {}
			}
			return info();
		},

		seek(seconds) {
			const video = pickVideo();
			if (!video) return info();
			try { video.currentTime = clampTarget(video, seconds); } catch (_) {}
			return info();
		},

		seekBy(delta) {
			const video = pickVideo();
			if (!video) return info();
			const change = Number(delta);
			if (!Number.isFinite(change)) return info();
			try { video.currentTime = clampTarget(video, Number(video.currentTime) + change); } catch (_) {}
			return info();
		},

		setRate(rate) {
			const video = pickVideo();
			if (!video) return info();
			const value = Math.min(4, Math.max(0.25, Number(rate)));
			if (!Number.isFinite(value)) return info();
			try { video.playbackRate = value; } catch (_) {}
			return info();
		},

		// Hide the video picture with CSS while leaving playback (and the audio
		// track) completely untouched. The host calls this again after navigation.
		applyAudioOnly,

		// Record the selected video's audio track. The host starts this from a
		// button click (so play() is allowed) and later collects the encoded
		// audio as base64 to send to the configured speech-to-text API.
		audioCaptureStatus,

		async startAudioCapture(fromStart) {
			if (audioCapture) return audioCaptureStatus();
			if (typeof MediaRecorder === "undefined") {
				return Object.assign(audioCaptureStatus(), { error: "当前内嵌页面不支持 MediaRecorder 录音" });
			}
			const video = pickVideo();
			if (!video) return Object.assign(audioCaptureStatus(), { error: "当前页面没有可录音的视频" });
			const captureStream =
				typeof video.captureStream === "function"
					? video.captureStream.bind(video)
					: typeof video.mozCaptureStream === "function"
						? video.mozCaptureStream.bind(video)
						: null;
			if (!captureStream) {
				return Object.assign(audioCaptureStatus(), { error: "当前页面不允许捕获视频音频" });
			}
			let stream;
			try {
				stream = captureStream();
			} catch (error) {
				return Object.assign(audioCaptureStatus(), {
					error: "无法捕获视频音频：" + String(error && error.message ? error.message : error),
				});
			}
			const audioTracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
			if (!audioTracks.length) {
				try { stream.getTracks().forEach((track) => track.stop()); } catch (_) {}
				return Object.assign(audioCaptureStatus(), {
					error: "没有从视频中获取到音频轨；该页面可能只提供受限/加密音频",
				});
			}
			const mime = captureAudioMime();
			const audioStream = new MediaStream(audioTracks);
			let recorder;
			try {
				recorder = mime ? new MediaRecorder(audioStream, { mimeType: mime }) : new MediaRecorder(audioStream);
			} catch (error) {
				try { audioTracks.forEach((track) => track.stop()); } catch (_) {}
				return Object.assign(audioCaptureStatus(), {
					error: "无法创建录音器：" + String(error && error.message ? error.message : error),
				});
			}
			audioCapture = {
				recorder,
				chunks: [],
				stream: audioStream,
				video,
				mime: recorder.mimeType || mime || "audio/webm",
				startTime: 0,
				error: "",
			};
			recorder.ondataavailable = (event) => {
				if (event.data && event.data.size) audioCapture && audioCapture.chunks.push(event.data);
			};
			recorder.onerror = (event) => {
				if (audioCapture) {
					const err = event && event.error ? event.error.message : "录音器出错";
					audioCapture.error = String(err || "录音器出错");
				}
			};
			try {
				recorder.start(1000);
			} catch (error) {
				const message = String(error && error.message ? error.message : error);
				try { recorder.stream.getTracks().forEach((track) => track.stop()); } catch (_) {}
				audioCapture = null;
				return {
					active: false,
					seconds: 0,
					duration: 0,
					ended: false,
					paused: true,
					bytes: 0,
					state: "inactive",
					error: "无法开始录音：" + message,
				};
			}
			if (fromStart !== false) {
				try { video.currentTime = 0; } catch (_) {}
			}
			try {
				audioCapture.startTime = Number(video.currentTime) || 0;
				await video.play();
			} catch (error) {
				// Some players reject play() (DRM, login wall, or browser policy).
				// Keep the error until the host stops this capture and releases the
				// audio track, instead of leaving a silent recorder behind.
				audioCapture.error = "无法播放视频以录音：" + String(error && error.message ? error.message : error);
			}
			return audioCaptureStatus();
		},

		stopAudioCapture() {
			const capture = audioCapture;
			if (!capture) {
				return { ok: false, error: "没有正在进行的录音", bytes: 0 };
			}
			audioCapture = null;
			// "停止并整理" ends the recording session, so don't keep talking in
			// the background while the user is reading the generated notes.
			try { capture.video.pause(); } catch (_) {}
			const seconds = Number(capture.video.currentTime) || 0;
			const duration = Number(capture.video.duration) || 0;
			const startTime = Number(capture.startTime) || 0;
			return new Promise((resolve) => {
				let settled = false;
				const finish = async () => {
					if (settled) return;
					settled = true;
					try {
						const blob = new Blob(capture.chunks, { type: capture.mime || "audio/webm" });
						const buffer = await blob.arrayBuffer();
						const bytes = new Uint8Array(buffer);
						let binary = "";
						const step = 0x8000;
						for (let offset = 0; offset < bytes.length; offset += step) {
							binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + step));
						}
						resolve({
							ok: bytes.byteLength > 0,
							error: bytes.byteLength > 0 ? "" : "没有录到音频数据",
							base64: btoa(binary),
							bytes: bytes.byteLength,
							mime: blob.type || capture.mime || "audio/webm",
							startTime,
							endTime: seconds,
							duration,
							startedAt: Date.now(),
						});
					} catch (error) {
						resolve({
							ok: false,
							error: "读取录音数据失败：" + String(error && error.message ? error.message : error),
							bytes: 0,
						});
					} finally {
						try { capture.stream.getTracks().forEach((track) => track.stop()); } catch (_) {}
					}
				};
				if (capture.recorder.state === "inactive") {
					void finish();
					return;
				}
				capture.recorder.addEventListener("stop", () => void finish(), { once: true });
				try {
					capture.recorder.stop();
				} catch (error) {
					resolve({
						ok: false,
						error: "停止录音失败：" + String(error && error.message ? error.message : error),
						bytes: 0,
					});
				}
			});
		},
	};

	const dispatch = (action, args) => {
		try {
			if (!Object.prototype.hasOwnProperty.call(actions, action)) return info();
			if (!Array.isArray(args)) args = [];
			const result = actions[action].apply(null, args);
			return result;
		} catch (error) {
			const fallback = info();
			return Object.assign({}, fallback, { error: String(error && error.message ? error.message : error) });
		}
	};

	window[KEY] = { version: 1, dispatch };
	return true;
})();
`;

/** Keep target="_blank" links inside the pane instead of creating stray windows. */
export const LINK_HANDLER_SCRIPT = String.raw`
(() => {
	const KEY = "__videoNotesObsidianLinkHandlerV1";
	try {
		if (window[KEY]) return true;
		window[KEY] = true;
	} catch (_) { return false; }

	document.addEventListener("click", (event) => {
		if (event.defaultPrevented || event.button !== 0) return;
		const target = event.target;
		const anchor = target && typeof target.closest === "function"
			? target.closest("a[href]")
			: null;
		if (!anchor) return;
		if (anchor.target && anchor.target.toLowerCase() === "_blank") {
			anchor.target = "_self";
		}
	}, true);
	return true;
})();
`;

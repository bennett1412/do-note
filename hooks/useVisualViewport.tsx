import { useEffect, useState } from "react";

export type VisualViewportMetrics = {
	height: number;
	offsetTop: number;
	keyboardOpen: boolean;
};

const KEYBOARD_OPEN_THRESHOLD_PX = 120;

/**
 * Tracks window.visualViewport height and offsetTop while enabled (e.g. when a
 * note editor modal is open) so mobile browsers like iOS Safari keep the editor
 * and bottom toolbar framed above the on-screen keyboard.
 */
export const useVisualViewport = (enabled: boolean): VisualViewportMetrics | null => {
	const [metrics, setMetrics] = useState<VisualViewportMetrics | null>(null);

	useEffect(() => {
		if (!enabled || typeof window === "undefined") {
			setMetrics(null);
			return;
		}

		const vv = window.visualViewport;
		if (!vv) {
			setMetrics(null);
			return;
		}

		let rafId: number | null = null;
		const update = () => {
			if (rafId !== null) return;
			rafId = window.requestAnimationFrame(() => {
				rafId = null;
				const height = Math.round(vv.height);
				const offsetTop = Math.round(vv.offsetTop);
				const keyboardOpen = window.innerHeight - height > KEYBOARD_OPEN_THRESHOLD_PX;
				setMetrics((prev) => {
					if (
						prev &&
						prev.height === height &&
						prev.offsetTop === offsetTop &&
						prev.keyboardOpen === keyboardOpen
					) {
						return prev;
					}
					return { height, offsetTop, keyboardOpen };
				});
			});
		};

		update();
		vv.addEventListener("resize", update);
		vv.addEventListener("scroll", update);
		window.addEventListener("orientationchange", update);

		return () => {
			if (rafId !== null) {
				window.cancelAnimationFrame(rafId);
			}
			vv.removeEventListener("resize", update);
			vv.removeEventListener("scroll", update);
			window.removeEventListener("orientationchange", update);
		};
	}, [enabled]);

	return metrics;
};

import type { NodeViewRenderer } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";

/** An image copied from another note (Work Item 175): its `src` there, relative to `note`. */
export type ImageCopy = { note: string; src: string };

/** What an image node waits on before it has a `src`: a pasted or dropped file, or an image to copy from another note. */
export type ImageUpload = File | ImageCopy;

type UploadOptions = {
	getPath: () => string;
	upload: (path: string, image: ImageUpload) => Promise<string>;
	onError: (error: unknown) => void;
};

export function withImageUploads(
	render: NodeViewRenderer,
	{ getPath, upload, onError }: UploadOptions,
): NodeViewRenderer {
	const uploads = new Map<string, Promise<string>>();

	async function startUpload(path: string, image: ImageUpload) {
		try {
			return await upload(path, image);
		} catch (error) {
			onError(error);
			throw error;
		}
	}

	return (props) => {
		const view = render(props);
		const update = view.update?.bind(view);
		const destroy = view.destroy?.bind(view);
		let uploadId: string | null = null;

		function updateUpload(node: Node) {
			const { id, file } = pendingUpload(node);
			if (id === uploadId) return;
			uploadId = id;
			if (!id || !file) return;
			const path = getPath();
			const key = JSON.stringify([path, id]);
			let request = uploads.get(key);
			if (!request) {
				request = startUpload(path, file).finally(() => uploads.delete(key));
				uploads.set(key, request);
			}

			function finish(src: string | null) {
				if (uploadId !== id || getPath() !== path || props.editor.isDestroyed)
					return;
				const pos = props.getPos();
				if (pos === undefined) return;
				const state = props.view.state;
				const current = state.doc.nodeAt(pos);
				if (current?.type !== node.type || pendingUpload(current).id !== id)
					return;

				props.view.dispatch(
					state.tr.setNodeMarkup(pos, undefined, {
						...current.attrs,
						...(src === null ? {} : { src }),
						uploadId: null,
						uploadStatus: src === null ? "error" : null,
						uploadFile: null,
					}),
				);
			}

			void request.then(
				(src) => finish(src),
				() => finish(null),
			);
		}

		if (update) {
			view.update = (...args) => {
				const accepted = update(...args);
				if (accepted) updateUpload(args[0]);
				return accepted;
			};
		}
		view.destroy = () => {
			uploadId = null;
			destroy?.();
		};
		updateUpload(props.node);
		return view;
	};
}

function pendingUpload(node: Node) {
	const { src, uploadId, uploadFile } = node.attrs;
	return !src && typeof uploadId === "string" && isImageUpload(uploadFile)
		? { id: uploadId, file: uploadFile }
		: { id: null, file: null };
}

function isImageUpload(value: unknown): value is ImageUpload {
	if (value instanceof File) return true;
	const copy = value as Partial<ImageCopy> | null;
	return (
		typeof copy === "object" &&
		copy !== null &&
		typeof copy.note === "string" &&
		typeof copy.src === "string"
	);
}

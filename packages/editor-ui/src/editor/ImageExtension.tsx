// Adapted from Hubble's desktop app (apps/desktop/src/editor: ImageExtension.tsx,
// ImageNodeView.tsx, handleImagePaste.ts). Where an image is saved and how it is
// read back is the host's business, passed in as an `ImageHost`.
import { type ImageCopy, type ImageUpload, withImageUploads } from "@pm/editor";
import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import {
	type NodeViewProps,
	NodeViewWrapper,
	ReactNodeViewRenderer,
} from "@tiptap/react";
import { type CSSProperties, useEffect, useState } from "react";

export type ImageHost = {
	/** Saves an image pasted or dropped into the note at `path`; resolves to the `src` to write in its Markdown. */
	save: (path: string, file: File) => Promise<string>;
	/** The URL to show for an image `src` in the note at `path` (a relative `src` is relative to the note). */
	load: (path: string, src: string) => Promise<string>;
	onError: (error: unknown) => void;
};

/** The copied HTML's attribute naming the note a local image's `src` is relative to. */
const SOURCE_NOTE_ATTRIBUTE = "data-pm-source-note";

/**
 * An image node that shows the note's local images through the host, and saves pasted ones.
 * A local image copied from one note and pasted into another is copied into the
 * other note's own images, as a pasted image file would be (Work Item 175).
 */
export function createImageExtension(
	getPath: () => string,
	host: ImageHost,
) {
	return Image.extend({
		group: "block tableCellContent",
		addAttributes() {
			return {
				...this.parent?.(),
				uploadId: { default: null, renderHTML: () => ({}) },
				uploadStatus: { default: null, renderHTML: () => ({}) },
				uploadFile: { default: null, renderHTML: () => ({}) },
				width: { default: null, renderHTML: () => ({}) },
				height: { default: null, renderHTML: () => ({}) },
				// Copied HTML says which note a local `src` is relative to; a paste reads it back.
				sourceNote: {
					default: null,
					parseHTML: (element) => element.getAttribute(SOURCE_NOTE_ATTRIBUTE),
					renderHTML: (attributes) =>
						isLocalSrc(String(attributes.src ?? ""))
							? { [SOURCE_NOTE_ATTRIBUTE]: getPath() }
							: {},
				},
			};
		},
		addProseMirrorPlugins() {
			return [
				...(this.parent?.() ?? []),
				new Plugin({
					props: {
						transformPasted: (slice) => adoptPastedImages(slice, getPath()),
					},
				}),
			];
		},
		addNodeView() {
			return withImageUploads(
				ReactNodeViewRenderer((props: NodeViewProps) => (
					<ImageNodeView {...props} path={getPath()} host={host} />
				)),
				{
					getPath,
					upload: (path, image) => uploadImage(host, path, image),
					onError: host.onError,
				},
			);
		},
	}).configure({ inline: false, allowBase64: true });
}

/**
 * A pasted slice whose local images from another note wait to be copied into
 * the note at `path`. Images from this note, and images from the web, keep
 * their `src`.
 */
export function adoptPastedImages(slice: Slice, path: string): Slice {
	const content = adoptImagesIn(slice.content, path);
	return content === slice.content
		? slice
		: new Slice(content, slice.openStart, slice.openEnd);
}

function adoptImagesIn(fragment: Fragment, path: string): Fragment {
	let changed = false;
	const nodes: Node[] = [];
	fragment.forEach((node) => {
		const adopted = adoptImage(node, path);
		if (adopted !== node) changed = true;
		nodes.push(adopted);
	});
	return changed ? Fragment.from(nodes) : fragment;
}

function adoptImage(node: Node, path: string): Node {
	if (node.type.name !== "image") {
		const content = adoptImagesIn(node.content, path);
		return content === node.content ? node : node.copy(content);
	}
	const { src, sourceNote } = node.attrs;
	if (typeof sourceNote !== "string") return node;
	if (sourceNote === path || typeof src !== "string" || !isLocalSrc(src)) {
		return node.type.create({ ...node.attrs, sourceNote: null }, null, node.marks);
	}
	const copy: ImageCopy = { note: sourceNote, src };
	return node.type.create(
		{
			...node.attrs,
			src: "",
			sourceNote: null,
			uploadId: crypto.randomUUID(),
			uploadStatus: "uploading",
			uploadFile: copy,
		},
		null,
		node.marks,
	);
}

/**
 * Saves a pasted or dropped file, or a copy of another note's image, for the note
 * at `path`; resolves to the `src` to write. An image that can't be read from the
 * other note keeps the `src` it had there.
 */
async function uploadImage(
	host: ImageHost,
	path: string,
	image: ImageUpload,
): Promise<string> {
	if (image instanceof File) return host.save(path, image);
	const url = await host.load(image.note, image.src).catch(() => null);
	if (!url) return image.src;
	return host.save(path, dataUrlToFile(url));
}

function dataUrlToFile(url: string): File {
	const [head = "", data = ""] = url.split(",", 2);
	const type = /^data:([^;,]+)/.exec(head)?.[1] ?? "";
	const bytes = head.endsWith(";base64")
		? Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
		: new TextEncoder().encode(decodeURIComponent(data));
	return new File([bytes], "image", { type });
}

/** A `src` that points at a file, not at the web or inline data. */
function isLocalSrc(src: string): boolean {
	return src.length > 0 && !/^[a-z][a-z0-9+.-]*:/i.test(src);
}

function ImageNodeView({
	node,
	selected,
	path,
	host,
}: NodeViewProps & { path: string; host: ImageHost }) {
	const src = String(node.attrs.src ?? "");
	const uploading = typeof node.attrs.uploadId === "string" && !src;
	const local = isLocalSrc(src);
	const [loaded, setLoaded] = useState<{
		key: string;
		url: string | null;
	} | null>(null);
	const key = `${path}\n${src}`;

	useEffect(() => {
		if (!local) return;
		let current = true;
		host.load(path, src).then(
			(url) => current && setLoaded({ key, url }),
			() => current && setLoaded({ key, url: null }),
		);
		return () => {
			current = false;
		};
	}, [host, key, local, path, src]);

	const width = typeof node.attrs.width === "number" ? node.attrs.width : null;
	const height =
		typeof node.attrs.height === "number" ? node.attrs.height : null;
	const frameStyle =
		width && height
			? ({
					inlineSize: `${width}px`,
					aspectRatio: `${width} / ${height}`,
				} satisfies CSSProperties)
			: undefined;
	const url = local ? (loaded?.key === key ? loaded.url : undefined) : src;

	return (
		<NodeViewWrapper as="div" data-drag-handle>
			<div
				className={
					frameStyle ? "pm-image-frame pm-image-frame-measured" : "pm-image-frame"
				}
				style={frameStyle}
			>
				{uploading ? (
					<div
						className="pm-image-upload-placeholder"
						role="status"
						aria-label="Saving image"
					>
						<div className="pm-image-upload-placeholder-shimmer" />
					</div>
				) : url === undefined ? null : url ? (
					<img
						src={url}
						alt={node.attrs.alt || ""}
						title={node.attrs.title || ""}
						className={selected ? "outline-2 outline-blue-400" : ""}
					/>
				) : (
					<div className="pm-image-missing">Image unavailable</div>
				)}
			</div>
		</NodeViewWrapper>
	);
}

/** Pastes the clipboard's image, if it holds one, as an image saved through the host. */
export function handleImagePaste(editor: Editor, event: ClipboardEvent): boolean {
	const item = Array.from(event.clipboardData?.items ?? []).find((entry) =>
		entry.type.startsWith("image/"),
	);
	const file = item?.getAsFile();
	if (!file) return false;
	event.preventDefault();
	void insertUploadImage(editor, file);
	return true;
}

/** Drops an image file where it lands, saved through the host. */
export function handleImageDrop(editor: Editor, event: DragEvent): boolean {
	const file = Array.from(event.dataTransfer?.files ?? []).find((entry) =>
		entry.type.startsWith("image/"),
	);
	if (!file) return false;
	event.preventDefault();
	const pos = editor.view.posAtCoords({
		left: event.clientX,
		top: event.clientY,
	})?.pos;
	void insertUploadImage(editor, file, pos);
	return true;
}

async function insertUploadImage(editor: Editor, file: File, pos?: number) {
	const size = placeholderSize(await decodeImageSize(file));
	const imageNode = editor.schema.nodes.image?.create({
		src: "",
		alt: "",
		uploadId: crypto.randomUUID(),
		uploadStatus: "uploading",
		uploadFile: file,
		width: size.width,
		height: size.height,
	});
	const paragraphNode = editor.schema.nodes.paragraph?.create();
	if (!imageNode || !paragraphNode || editor.isDestroyed) return;

	const insertPos = pos ?? editor.state.selection.from;
	const transaction = editor.state.tr.insert(insertPos, [
		imageNode,
		paragraphNode,
	]);
	const cursorPos = insertPos + imageNode.nodeSize + 1;
	editor.view.dispatch(
		transaction.setSelection(
			TextSelection.near(transaction.doc.resolve(cursorPos)),
		),
	);
	editor.commands.focus();
}

function decodeImageSize(
	file: File,
): Promise<{ width: number; height: number }> {
	return new Promise((resolve) => {
		const url = URL.createObjectURL(file);
		const img = new window.Image();
		const done = (size: { width: number; height: number }) => {
			URL.revokeObjectURL(url);
			resolve(size);
		};
		img.onload = () =>
			done({ width: img.naturalWidth || 640, height: img.naturalHeight || 360 });
		img.onerror = () => done({ width: 640, height: 360 });
		img.src = url;
	});
}

function placeholderSize({ width, height }: { width: number; height: number }) {
	const maxWidth = 900;
	if (width <= maxWidth) return { width, height };
	return { width: maxWidth, height: Math.round((height / width) * maxWidth) };
}

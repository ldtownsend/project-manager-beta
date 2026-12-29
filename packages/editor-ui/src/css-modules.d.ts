declare module "*.module.css" {
	const classes: Record<string, string>;
	export default classes;
}

// Not in Hubble, whose Vite types declared plain CSS imports.
declare module "*.css";

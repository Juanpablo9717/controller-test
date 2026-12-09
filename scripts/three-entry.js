// Only the Three.js pieces the app uses. Rebuild src/vendor/three.min.js with:
//   npx esbuild scripts/three-entry.js --bundle --minify --format=esm --outfile=src/vendor/three.min.js
// (run from a folder where `npm i three@0.187.0` is installed, or with NODE_PATH pointing to it)
export {
  WebGLRenderer, Scene, OrthographicCamera, Group, Mesh, BufferGeometry, BufferAttribute, CapsuleGeometry,
  EdgesGeometry, LineSegments, LineBasicMaterial, MeshMatcapMaterial, MeshBasicMaterial, CanvasTexture, Color, Vector3, Quaternion, Euler, SRGBColorSpace,
} from 'three';
export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

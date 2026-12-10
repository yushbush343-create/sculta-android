import * as THREE from '../vendor/three/build/three.module.js';
import { OrbitControls } from '../vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { collectSceneItems, toArrayBuffer } from './scene-tree.mjs';

function disposeObject(root) {
  if (!root) return;
  root.traverse((object) => {
    object.geometry?.dispose?.();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (value && value.isTexture) value.dispose();
      }
      material.dispose?.();
    }
  });
}

export class ScultaViewport {
  constructor({ container, canvas, onSceneChange = () => {}, onSelectionChange = () => {} }) {
    if (!container || !canvas) throw new TypeError('A viewport container and canvas are required.');

    this.container = container;
    this.canvas = canvas;
    this.onSceneChange = onSceneChange;
    this.onSelectionChange = onSelectionChange;
    this.loader = new GLTFLoader();
    this.raycaster = new THREE.Raycaster();
    this.pointerStart = null;
    this.modelRoot = null;
    this.selectedObject = null;
    this.selectionBox = null;
    this.sceneItems = [];
    this.disposed = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x11181b);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.001, 10000);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(6, 5, 7);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setClearColor(0x11181b, 1);

    this.scene.add(new THREE.HemisphereLight(0xdcecff, 0x29352f, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.3);
    keyLight.position.set(7, 10, 8);
    this.scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x8bcbb6, 0.75);
    fillLight.position.set(-7, 3, -5);
    this.scene.add(fillLight);

    this.grid = new THREE.GridHelper(10, 20, 0x3a7461, 0x293b36);
    this.grid.position.y = -0.001;
    this.scene.add(this.grid);
    this.axes = new THREE.AxesHelper(1.25);
    this.scene.add(this.axes);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.01;
    this.controls.maxDistance = 100000;
    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    this.controls.target.set(0, 0, 0);

    this.resizeObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => this.resize())
      : null;
    this.resizeObserver?.observe(container);
    window.addEventListener('resize', this.handleResize);
    this.handleResize = () => this.resize();
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);

    this.frameId = 0;
    this.animate();
    this.resize();
  }

  handleResize = () => this.resize();

  handlePointerDown = (event) => {
    this.pointerStart = { x: event.clientX, y: event.clientY };
  };

  handlePointerUp = (event) => {
    if (!this.pointerStart || this.disposed) return;
    const dx = event.clientX - this.pointerStart.x;
    const dy = event.clientY - this.pointerStart.y;
    this.pointerStart = null;
    if (Math.hypot(dx, dy) > 7 || !this.modelRoot) return;

    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.modelRoot, true);
    this.selectObject(hits[0]?.object?.uuid ?? null);
  };

  animate = () => {
    if (this.disposed) return;
    this.frameId = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  resize() {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  async setModel(bytes) {
    if (this.disposed) throw new Error('The viewport has been disposed.');
    const data = toArrayBuffer(bytes);
    const gltf = await new Promise((resolve, reject) => {
      this.loader.parse(data, '', resolve, reject);
    });
    if (this.disposed) {
      disposeObject(gltf.scene);
      return [];
    }

    this.clearModel();
    this.modelRoot = gltf.scene;
    this.scene.add(this.modelRoot);
    this.sceneItems = collectSceneItems(this.modelRoot);
    this.onSceneChange(this.sceneItems);
    this.canvas.hidden = false;
    this.fit();
    return this.sceneItems;
  }

  clearModel() {
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.geometry.dispose();
      this.selectionBox.material.dispose();
      this.selectionBox = null;
    }
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      disposeObject(this.modelRoot);
      this.modelRoot = null;
    }
    this.selectedObject = null;
    this.sceneItems = [];
    this.onSceneChange([]);
    this.onSelectionChange(null);
  }

  selectObject(id) {
    if (!id || !this.modelRoot) {
      this.setSelection(null);
      return false;
    }
    let match = null;
    this.modelRoot.traverse((object) => {
      if (object.uuid === id) match = object;
    });
    if (!match) return false;
    this.setSelection(match);
    return true;
  }

  setSelection(object) {
    this.selectedObject = object;
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.geometry.dispose();
      this.selectionBox.material.dispose();
      this.selectionBox = null;
    }
    if (object) {
      this.selectionBox = new THREE.BoxHelper(object, 0x44d7a8);
      this.scene.add(this.selectionBox);
      this.selectionBox.update();
    }
    this.onSelectionChange(object ? {
      id: object.uuid,
      name: object.name || (object.isMesh ? 'Mesh' : 'Group'),
      type: object.isMesh ? 'Mesh' : 'Group'
    } : null);
  }

  fit() {
    if (!this.modelRoot) return;
    const bounds = new THREE.Box3().setFromObject(this.modelRoot);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.01);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * 1.35;
    this.controls.target.copy(sphere.center);
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(sphere.center).add(new THREE.Vector3(1, 0.78, 1).normalize().multiplyScalar(distance));
    this.camera.near = Math.max(radius / 1000, 0.001);
    this.camera.far = Math.max(radius * 1000, 1000);
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = Math.max(radius / 100, 0.001);
    this.controls.maxDistance = Math.max(radius * 100, 10);
    this.controls.update();
  }

  setView(view) {
    if (!this.modelRoot) return;
    const bounds = new THREE.Box3().setFromObject(this.modelRoot);
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.01);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * 1.4;
    const directions = {
      front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1),
      right: new THREE.Vector3(1, 0, 0),
      left: new THREE.Vector3(-1, 0, 0),
      top: new THREE.Vector3(0, 1, 0),
      bottom: new THREE.Vector3(0, -1, 0),
      iso: new THREE.Vector3(1, 0.8, 1).normalize()
    };
    const direction = directions[view] || directions.iso;
    this.camera.up.copy(view === 'top' || view === 'bottom'
      ? new THREE.Vector3(0, 0, -1)
      : new THREE.Vector3(0, 1, 0));
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.controls.dispose();
    this.clearModel();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.axes.geometry.dispose();
    this.axes.material.dispose();
    this.renderer.dispose();
  }
}

import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const ASSET = (folder, name) => `assets/models/${folder}/${name}.glb`;
const TILE = 18;
const BLOCK = 126;
const GRID_COUNT = 7;
const ROAD_LINES = Array.from({ length: GRID_COUNT }, (_, i) => -378 + i * BLOCK);
const WORLD_EDGE = 400;
const WORLD_MIN = -387;
const WORLD_SIZE = 774;

const viewport = $('viewport');
const loadingPanel = $('loading');
const loadLabel = $('load-label');
const loadFill = $('load-fill');
const errorPanel = $('fatal-error');
const toast = $('toast');
const input = new Set();
const clock = new THREE.Clock();

let renderer;
let scene;
let camera;
let player;
let playerModel;
let playerMixer;
let playerClips = {};
let activePlayerAction = null;
let cameraOrbit = 0;
let cameraDistance = 14;
let cars = [];
let cops = [];
let pedestrians = [];
let pickups = [];
let buildingColliders = [];
let streetLamps = [];
let roadNodes = [];
let assets = { cars: {}, buildings: {}, characters: {}, roads: {}, props: {}, nature: {} };
const roadInstances = new Map();
let wanted = 0;
let missionComplete = false;
let started = false;
let escapeSeconds = 0;
let arrestSeconds = 0;
let toastSeconds = 0;
let frameSeconds = 0;
let frameCount = 0;
let fps = 0;
let worldTime = 21.78;
let lastPlayerPosition = new THREE.Vector3();

const mission = {
  safehouse: new THREE.Vector3(-315, 0, -315),
  parcels: [
    { position: new THREE.Vector3(0, 0, -378), found: false },
    { position: new THREE.Vector3(252, 0, 0), found: false },
    { position: new THREE.Vector3(0, 0, 252), found: false },
  ],
};

const city = {
  ground: null,
  mapBuildings: [],
  buildingBounds: [],
  gridPoints: [],
};

function showFatal(message) {
  errorPanel.textContent = message;
  errorPanel.hidden = false;
  loadingPanel.hidden = true;
}

window.addEventListener('error', (event) => {
  if (!started && !errorPanel.hidden) return;
  showFatal(`Oyun yüklenemedi. ${event.message || 'Tarayıcı konsolunda hata ayrıntısı bulunuyor.'}`);
});

const loadingManager = new THREE.LoadingManager();
loadingManager.onProgress = (_url, loaded, total) => {
  loadLabel.textContent = `Varlıklar hazırlanıyor · ${loaded} / ${total}`;
  loadFill.style.width = `${Math.round((loaded / Math.max(total, 1)) * 100)}%`;
};
const loader = new GLTFLoader(loadingManager);

async function loadAsset(folder, name) {
  const result = await loader.loadAsync(ASSET(folder, name));
  result.scene.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
    if (object.material) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if ('roughness' in material && material.roughness < 0.38) material.roughness = 0.38;
      }
    }
  });
  return result;
}

async function loadAllAssets() {
  const jobs = [];
  const add = (group, names) => names.forEach((name) => {
    jobs.push(loadAsset(group, name).then((gltf) => { assets[group][name] = gltf; }));
  });
  add('cars', ['sedan', 'suv', 'hatchback-sports', 'taxi', 'police', 'van', 'ambulance']);
  add('buildings', [
    ...'abcdefghijklmn'.split('').map((letter) => `building-${letter}`),
    ...'abcde'.split('').map((letter) => `building-skyscraper-${letter}`),
  ]);
  add('characters', 'abcdefgh'.split('').map((letter) => `character-${letter}`));
  add('roads', ['road-straight', 'road-crossroad', 'road-intersection-line', 'road-crossroad-line', 'road-crossroad-path']);
  add('props', ['light-square', 'light-square-double', 'traffic-light', 'dumpster', 'electricity-pole']);
  add('nature', ['tree_palmTall', 'tree_palmShort', 'tree_default', 'tree_oak', 'plant_bush', 'plant_bushLarge']);
  await Promise.all(jobs);
}

function addMesh(parent, geometry, material, position, scale = 1, rotationY = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.copy(position);
  if (typeof scale === 'number') mesh.scale.setScalar(scale);
  else mesh.scale.copy(scale);
  mesh.rotation.y = rotationY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function decorateModel(root, { castShadow = true, receiveShadow = true } = {}) {
  root.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = castShadow;
      object.receiveShadow = receiveShadow;
    }
  });
}

function cloneStatic(folder, name, position, scale, rotationY = 0) {
  const root = assets[folder][name].scene.clone(true);
  root.position.copy(position);
  if (typeof scale === 'number') root.scale.setScalar(scale);
  else root.scale.copy(scale);
  root.rotation.y = rotationY;
  decorateModel(root);
  scene.add(root);
  return root;
}

function addBox(x, y, z, width, height, depth, material, parent = scene) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addWorld() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111c2a);
  scene.fog = new THREE.FogExp2(0x1b2932, 0.00088);

  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 32, 18),
    new THREE.MeshBasicMaterial({ color: 0x243848, side: THREE.BackSide, fog: false }),
  );
  scene.add(skyDome);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(2200, 2200),
    new THREE.MeshStandardMaterial({ color: 0x173846, roughness: 0.26, metalness: 0.12 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = -0.38;
  water.receiveShadow = true;
  scene.add(water);

  const land = new THREE.Mesh(
    new THREE.PlaneGeometry(816, 816),
    new THREE.MeshStandardMaterial({ color: 0x485e4e, roughness: 1 }),
  );
  land.rotation.x = -Math.PI / 2;
  land.position.y = -0.12;
  land.receiveShadow = true;
  scene.add(land);
  city.ground = land;

  const hemi = new THREE.HemisphereLight(0xa6c4dc, 0x26312d, 1.58);
  scene.add(hemi);

  const moonLight = new THREE.DirectionalLight(0xc7d9ff, 2.05);
  moonLight.position.set(-170, 245, -110);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  moonLight.shadow.camera.left = -460;
  moonLight.shadow.camera.right = 460;
  moonLight.shadow.camera.top = 460;
  moonLight.shadow.camera.bottom = -460;
  moonLight.shadow.bias = -0.00035;
  scene.add(moonLight);

  const warmHorizon = new THREE.PointLight(0xf0996d, 145, 750, 1.8);
  warmHorizon.position.set(350, 95, 370);
  scene.add(warmHorizon);

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(13, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xffdbad, fog: false }),
  );
  moon.position.set(270, 245, -520);
  scene.add(moon);

  const starsGeometry = new THREE.BufferGeometry();
  const starPositions = [];
  for (let i = 0; i < 460; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = 0.12 + Math.random() * 1.18;
    const radius = 1180;
    starPositions.push(
      Math.cos(theta) * Math.sin(phi) * radius,
      Math.cos(phi) * radius + 110,
      Math.sin(theta) * Math.sin(phi) * radius,
    );
  }
  starsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  scene.add(new THREE.Points(starsGeometry, new THREE.PointsMaterial({ color: 0xd8e6ed, size: 1.7, sizeAttenuation: false, fog: false })));
}

function addRoadTile(name, position, rotationY = 0) {
  if (!roadInstances.has(name)) roadInstances.set(name, []);
  roadInstances.get(name).push({ position: position.clone(), rotationY, scale: new THREE.Vector3(TILE, TILE, TILE) });
}

function flushRoadInstances() {
  for (const [name, transforms] of roadInstances) {
    const template = assets.roads[name].scene;
    template.updateMatrixWorld(true);
    template.traverse((part) => {
      if (!part.isMesh) return;
      const instanced = new THREE.InstancedMesh(part.geometry, part.material, transforms.length);
      instanced.name = `street-${name}`;
      instanced.castShadow = true;
      instanced.receiveShadow = true;
      const localMeshMatrix = part.matrixWorld.clone();
      transforms.forEach((transform, index) => {
        const placement = new THREE.Matrix4().compose(
          transform.position,
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), transform.rotationY),
          transform.scale,
        );
        instanced.setMatrixAt(index, placement.multiply(localMeshMatrix));
      });
      instanced.instanceMatrix.needsUpdate = true;
      scene.add(instanced);
    });
  }
}

function createRoadGrid() {
  roadNodes = [];
  city.gridPoints = [];
  for (let ix = 0; ix < GRID_COUNT; ix++) {
    for (let iz = 0; iz < GRID_COUNT; iz++) {
      const x = ROAD_LINES[ix];
      const z = ROAD_LINES[iz];
      const node = { ix, iz, x, z, key: `${ix}:${iz}` };
      roadNodes.push(node);
      city.gridPoints.push(new THREE.Vector3(x, 0, z));
      addRoadTile('road-crossroad', new THREE.Vector3(x, 0.02, z));
    }
  }
  for (let ix = 0; ix < GRID_COUNT - 1; ix++) {
    for (let iz = 0; iz < GRID_COUNT; iz++) {
      for (let tile = 0; tile < 6; tile++) {
        const x = ROAD_LINES[ix] + TILE + tile * TILE;
        addRoadTile('road-straight', new THREE.Vector3(x, 0.018, ROAD_LINES[iz]), Math.PI / 2);
      }
    }
  }
  for (let iz = 0; iz < GRID_COUNT - 1; iz++) {
    for (let ix = 0; ix < GRID_COUNT; ix++) {
      for (let tile = 0; tile < 6; tile++) {
        const z = ROAD_LINES[iz] + TILE + tile * TILE;
        addRoadTile('road-straight', new THREE.Vector3(ROAD_LINES[ix], 0.019, z));
      }
    }
  }

  // Crosswalk decals and lane guides are separate kit models, placed where they improve readability.
  for (const [ix, iz] of [[1, 1], [2, 4], [4, 2], [5, 5]]) {
    const x = ROAD_LINES[ix];
    const z = ROAD_LINES[iz];
    cloneStatic('roads', 'road-intersection-line', new THREE.Vector3(x, 0.04, z), new THREE.Vector3(TILE, TILE, TILE));
  }
}

function addStreetLight(x, z, double = false) {
  const name = double ? 'light-square-double' : 'light-square';
  const root = cloneStatic('props', name, new THREE.Vector3(x, 0, z), 11, 0);
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffd58a }),
  );
  bulb.position.set(x, 7.2, z);
  scene.add(bulb);
  const light = new THREE.PointLight(0xffb565, 62, 52, 2.0);
  light.position.set(x, 7.0, z);
  light.castShadow = false;
  scene.add(light);
  streetLamps.push({ root, bulb, light });
}

function addStreetFixtures() {
  for (let ix = 0; ix < GRID_COUNT; ix++) {
    for (let iz = 0; iz < GRID_COUNT; iz++) {
      const x = ROAD_LINES[ix];
      const z = ROAD_LINES[iz];
      if ((ix + iz) % 2 === 0 && ix > 0 && iz > 0 && ix < 6 && iz < 6) {
        addStreetLight(x + 9.5, z + 9.5, (ix + iz) % 3 === 0);
      }
      if (ix % 2 === 1 && iz % 2 === 0 && ix < 6 && iz < 6) {
        cloneStatic('props', 'traffic-light', new THREE.Vector3(x - 7.5, 0, z - 7.5), 7.2, Math.PI / 2);
      }
    }
  }
  for (const [x, z] of [[-290, -210], [290, -210], [-164, 210], [164, 336], [336, 164], [-336, 336]]) {
    cloneStatic('props', 'dumpster', new THREE.Vector3(x, 0, z), 7.2, Math.PI * 0.15);
  }
}

function seeded(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function measureBuilding(root) {
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  return {
    minX: bounds.min.x,
    maxX: bounds.max.x,
    minZ: bounds.min.z,
    maxZ: bounds.max.z,
  };
}

function placeBuilding(name, x, z, scale, yaw = 0) {
  const root = cloneStatic('buildings', name, new THREE.Vector3(x, 0, z), scale, yaw);
  const bounds = measureBuilding(root);
  const collider = { ...bounds, root };
  buildingColliders.push(collider);
  city.mapBuildings.push(collider);
  return root;
}

function addPark(ix, iz, random) {
  const left = ROAD_LINES[ix] + 11;
  const right = ROAD_LINES[ix + 1] - 11;
  const near = ROAD_LINES[iz] + 11;
  const far = ROAD_LINES[iz + 1] - 11;
  const centerX = (left + right) * 0.5;
  const centerZ = (near + far) * 0.5;
  const grass = new THREE.Mesh(
    new THREE.BoxGeometry(right - left, 0.24, far - near),
    new THREE.MeshStandardMaterial({ color: ix === 0 && iz === 0 ? 0x556e55 : 0x4e6c55, roughness: 1 }),
  );
  grass.position.set(centerX, 0.03, centerZ);
  grass.receiveShadow = true;
  scene.add(grass);
  const treeNames = ['tree_palmTall', 'tree_palmShort', 'tree_default', 'tree_oak'];
  for (let i = 0; i < 8; i++) {
    const x = left + 10 + random() * (right - left - 20);
    const z = near + 10 + random() * (far - near - 20);
    const tree = cloneStatic('nature', treeNames[Math.floor(random() * treeNames.length)], new THREE.Vector3(x, 0.1, z), 8.4 + random() * 2.3, random() * Math.PI * 2);
    tree.scale.multiplyScalar(0.9 + random() * 0.25);
    if (ix === 0 && iz === 0 && Math.hypot(x - player.position.x, z - player.position.z) < 8) tree.visible = false;
  }
  for (let i = 0; i < 10; i++) {
    const x = left + 7 + random() * (right - left - 14);
    const z = near + 7 + random() * (far - near - 14);
    const bush = cloneStatic('nature', random() > 0.5 ? 'plant_bush' : 'plant_bushLarge', new THREE.Vector3(x, 0, z), 4.5 + random() * 2.0, random() * Math.PI * 2);
    if (ix === 0 && iz === 0 && Math.hypot(x - player.position.x, z - player.position.z) < 5) bush.visible = false;
  }
  // Open plaza at the safehouse, with a lit return point and a visible island sign.
  if (ix === 0 && iz === 0) {
    const signMat = new THREE.MeshStandardMaterial({ color: 0x243b3a, emissive: 0x296658, emissiveIntensity: 1.25, roughness: 0.75 });
    const sign = addBox(centerX + 29, 2.1, centerZ + 35, 5.6, 4.2, 0.6, signMat);
    sign.rotation.y = -Math.PI / 4;
    const light = new THREE.PointLight(0x78dfbd, 30, 26, 2);
    light.position.set(centerX + 29, 4.2, centerZ + 35);
    scene.add(light);
  }
}

function buildCity() {
  createRoadGrid();
  flushRoadInstances();
  const random = seeded(47591);
  const buildingNames = 'abcdefghijklmn'.split('').map((letter) => `building-${letter}`);
  const towerNames = 'abcde'.split('').map((letter) => `building-skyscraper-${letter}`);
  for (let ix = 0; ix < GRID_COUNT - 1; ix++) {
    for (let iz = 0; iz < GRID_COUNT - 1; iz++) {
      const isSafehouse = ix === 0 && iz === 0;
      const isPark = isSafehouse || (ix === 4 && iz === 1) || (ix === 1 && iz === 4) || ((ix * 3 + iz * 5) % 13 === 0);
      if (isPark) {
        addPark(ix, iz, random);
        continue;
      }
      const x0 = ROAD_LINES[ix] + 15;
      const z0 = ROAD_LINES[iz] + 15;
      const x1 = ROAD_LINES[ix + 1] - 15;
      const z1 = ROAD_LINES[iz + 1] - 15;
      const isDowntown = ix >= 2 && ix <= 4 && iz >= 2 && iz <= 4;
      const count = isDowntown ? 3 : 2;
      for (let n = 0; n < count; n++) {
        const col = n % 2;
        const row = Math.floor(n / 2);
        const x = x0 + 26 + col * 49 + (random() - 0.5) * 8;
        const z = z0 + 29 + row * 50 + (random() - 0.5) * 8;
        const name = isDowntown && random() > 0.46
          ? towerNames[Math.floor(random() * towerNames.length)]
          : buildingNames[Math.floor(random() * buildingNames.length)];
        const scale = isDowntown && name.startsWith('building-skyscraper') ? 38 + random() * 5 : 29 + random() * 3.4;
        placeBuilding(name, x, z, scale, Math.floor(random() * 4) * Math.PI / 2);
      }
    }
  }
  addStreetFixtures();

  // A broad harbor edge gives the island a readable silhouette and a small marina destination.
  const pierMaterial = new THREE.MeshStandardMaterial({ color: 0x765c45, roughness: 0.92 });
  const pier = addBox(270, 0.15, 408, 88, 0.4, 42, pierMaterial);
  addBox(270, 0.1, 389, 88, 0.5, 3, new THREE.MeshStandardMaterial({ color: 0xe3bb79, roughness: 0.7 }));
  for (let i = 0; i < 7; i++) {
    const x = 230 + i * 13;
    addBox(x, -1.3, 395, 1.4, 3.2, 1.4, new THREE.MeshStandardMaterial({ color: 0x594b3d, roughness: 1 }));
  }
  pier.receiveShadow = true;
}

function clipsByName(gltf) {
  const map = {};
  for (const clip of gltf.animations || []) map[clip.name.toLowerCase()] = clip;
  return map;
}

function playCharacterAnimation(mixer, clips, name, previous) {
  const clip = clips[name] || clips.idle || Object.values(clips)[0];
  if (!clip) return previous;
  const next = mixer.clipAction(clip);
  if (next === previous) return previous;
  next.reset().fadeIn(0.22).play();
  if (previous) previous.fadeOut(0.2);
  return next;
}

function createPlayer() {
  const gltf = assets.characters['character-a'];
  player = {
    position: mission.safehouse.clone(),
    yaw: 0.42,
    health: 100,
    cash: 1200,
    car: null,
    walkSpeed: 5.7,
    sprintSpeed: 8.8,
  };
  playerModel = cloneSkeleton(gltf.scene);
  playerModel.scale.setScalar(1.45);
  playerModel.position.copy(player.position);
  playerModel.rotation.y = player.yaw;
  decorateModel(playerModel);
  scene.add(playerModel);
  playerMixer = new THREE.AnimationMixer(playerModel);
  playerClips = clipsByName(gltf);
  activePlayerAction = playCharacterAnimation(playerMixer, playerClips, 'idle', null);
}

function vehicleBounds(vehicle, x = vehicle.position.x, z = vehicle.position.z) {
  const radius = vehicle.kind === 'police' ? 5.2 : 4.8;
  return { minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius };
}

function createVehicle({ model, x, z, yaw = 0, kind = 'traffic', speed = 0, moving = false, color = null }) {
  const source = assets.cars[model];
  const root = cloneSkeleton(source.scene);
  root.scale.setScalar(model === 'police' ? 4.0 : 4.15);
  root.position.set(x, 0, z);
  root.rotation.y = yaw;
  decorateModel(root);
  scene.add(root);
  const vehicle = {
    root, model, kind, position: new THREE.Vector3(x, 0, z), yaw, speed,
    moving, stolen: false, occupied: false, routeDirection: 1, routeAxis: 'x', routeLine: -378,
    radius: kind === 'police' ? 5.2 : 4.8,
    bodyLength: 10.4,
    lastRouteUpdate: 0,
    route: [],
    color,
    mixer: source.animations?.length ? new THREE.AnimationMixer(root) : null,
  };
  const vehicleClip = (source.animations || []).find((clip) => /wheel|drive|idle|static/i.test(clip.name));
  if (vehicle.mixer && vehicleClip) vehicle.mixer.clipAction(vehicleClip).play();
  cars.push(vehicle);
  return vehicle;
}

function makeTraffic() {
  const specs = [
    ['hatchback-sports', -220, -378, Math.PI / 2, 7.5, 'x', 1],
    ['suv', 110, -252, -Math.PI / 2, 8.4, 'x', -1],
    ['taxi', -40, -126, Math.PI / 2, 6.8, 'x', 1],
    ['sedan', 285, 0, -Math.PI / 2, 8.1, 'x', -1],
    ['van', -378, 120, 0, 6.2, 'z', 1],
    ['hatchback-sports', -252, -220, Math.PI, 7.4, 'z', -1],
    ['suv', 126, 260, 0, 6.6, 'z', 1],
    ['taxi', 252, 330, Math.PI, 7.3, 'z', -1],
  ];
  for (const [model, x, z, yaw, speed, routeAxis, direction] of specs) {
    const vehicle = createVehicle({ model, x, z, yaw, kind: 'traffic', speed, moving: true });
    vehicle.routeAxis = routeAxis;
    vehicle.routeLine = routeAxis === 'x' ? z : x;
    vehicle.routeDirection = direction;
  }
}

function makeParkedCars() {
  const specs = [
    ['sedan', -309, -312, Math.PI * 0.25],
    ['taxi', -246, 20, Math.PI / 2],
    ['suv', 126, -116, -Math.PI / 2],
    ['hatchback-sports', -116, 252, Math.PI / 2],
    ['van', 252, 116, Math.PI],
    ['ambulance', 0, 238, Math.PI / 2],
  ];
  for (const [model, x, z, yaw] of specs) createVehicle({ model, x, z, yaw, kind: 'parked' });
}

function makePedestrian(name, x, z, yaw, speed = 0.35) {
  const gltf = assets.characters[name];
  const root = cloneSkeleton(gltf.scene);
  root.scale.setScalar(1.42);
  root.position.set(x, 0, z);
  root.rotation.y = yaw;
  decorateModel(root);
  scene.add(root);
  const mixer = new THREE.AnimationMixer(root);
  const clips = clipsByName(gltf);
  let action = playCharacterAnimation(mixer, clips, speed > 0.1 ? 'walk' : 'idle', null);
  pedestrians.push({ root, mixer, clips, action, speed, direction: yaw, timer: 1 + Math.random() * 4, origin: new THREE.Vector3(x, 0, z) });
}

function makePedestrians() {
  const chars = Object.keys(assets.characters).filter((key) => key !== 'character-a');
  const positions = [
    [-340, -330], [-285, -344], [-340, -275], [-290, -270],
    [-120, -326], [-65, -326], [70, -185], [192, -61],
    [-188, 190], [70, 300], [300, 190], [-300, 100],
  ];
  positions.forEach(([x, z], i) => makePedestrian(chars[i % chars.length], x, z, Math.random() * Math.PI * 2, i % 3 === 0 ? 0.55 : 0.15));
}

function makePickups() {
  const base = new THREE.MeshStandardMaterial({ color: 0x66dfbc, roughness: 0.28, metalness: 0.16, emissive: 0x164e40, emissiveIntensity: 0.8 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xffd38a, roughness: 0.38, emissive: 0x593514, emissiveIntensity: 0.65 });
  for (const item of mission.parcels) {
    const group = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.0, 0.92), base);
    box.position.y = 1.1;
    box.castShadow = true;
    group.add(box);
    const band = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.12, 0.22), trim);
    band.position.y = 1.13;
    group.add(band);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.085, 8, 32), trim);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.12;
    group.add(ring);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 2.8, 17, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x58d9b6, transparent: true, opacity: 0.115, depthWrite: false, side: THREE.DoubleSide }),
    );
    beam.position.y = 8.5;
    group.add(beam);
    group.position.copy(item.position);
    scene.add(group);
    item.group = group;
    item.beam = beam;
    item.ring = ring;
  }
  const safeGlow = new THREE.Mesh(
    new THREE.TorusGeometry(3.4, 0.12, 8, 40),
    new THREE.MeshStandardMaterial({ color: 0xffc777, emissive: 0x7c4117, emissiveIntensity: 1.1, roughness: 0.4 }),
  );
  safeGlow.rotation.x = Math.PI / 2;
  safeGlow.position.set(mission.safehouse.x, 0.14, mission.safehouse.z);
  scene.add(safeGlow);
  mission.safeGlow = safeGlow;
}

function makeRoadGraph() {
  const byKey = new Map(roadNodes.map((node) => [node.key, node]));
  for (const node of roadNodes) {
    node.links = [
      byKey.get(`${node.ix - 1}:${node.iz}`),
      byKey.get(`${node.ix + 1}:${node.iz}`),
      byKey.get(`${node.ix}:${node.iz - 1}`),
      byKey.get(`${node.ix}:${node.iz + 1}`),
    ].filter(Boolean);
  }
}

function nearestRoadNode(position) {
  let best = roadNodes[0];
  let bestDistance = Infinity;
  for (const node of roadNodes) {
    const d = (position.x - node.x) ** 2 + (position.z - node.z) ** 2;
    if (d < bestDistance) { bestDistance = d; best = node; }
  }
  return best;
}

function findRoadRoute(start, end) {
  if (!start || !end || start.key === end.key) return [];
  const queue = [start];
  const previous = new Map([[start.key, null]]);
  while (queue.length) {
    const current = queue.shift();
    if (current.key === end.key) break;
    for (const next of current.links) {
      if (previous.has(next.key)) continue;
      previous.set(next.key, current);
      queue.push(next);
    }
  }
  if (!previous.has(end.key)) return [];
  const result = [];
  let node = end;
  while (node && node.key !== start.key) {
    result.push(node);
    node = previous.get(node.key);
  }
  return result.reverse();
}

function makeCop() {
  const actor = player.car || player;
  const candidates = roadNodes.filter((node) => Math.hypot(node.x - actor.position.x, node.z - actor.position.z) > 88);
  const point = candidates[Math.floor(Math.random() * candidates.length)] || roadNodes[roadNodes.length - 1];
  const cop = createVehicle({ model: 'police', x: point.x, z: point.z, yaw: 0, kind: 'police', speed: 0 });
  cop.route = findRoadRoute(point, nearestRoadNode(actor.position));
  cop.routeTimer = 0;
  cop.sirenLights = [
    new THREE.PointLight(0xff354e, 52, 22, 2),
    new THREE.PointLight(0x50a8ff, 52, 22, 2),
  ];
  cop.sirenLights[0].position.set(-1.2, 2.8, 0);
  cop.sirenLights[1].position.set(1.2, 2.8, 0);
  cop.root.add(...cop.sirenLights);
  cops.push(cop);
}

function setWanted(value) {
  wanted = clamp(value, 0, 5);
  while (cops.length < wanted) makeCop();
  while (cops.length > wanted) {
    const cop = cops.pop();
    scene.remove(cop.root);
    const index = cars.indexOf(cop);
    if (index >= 0) cars.splice(index, 1);
  }
  updateWantedUI();
}

function updateWantedUI() {
  $('wanted-stars').querySelectorAll('.star').forEach((node, index) => node.classList.toggle('on', index < wanted));
}

function collidesBuilding(x, z, radius) {
  for (const b of buildingColliders) {
    const closestX = clamp(x, b.minX, b.maxX);
    const closestZ = clamp(z, b.minZ, b.maxZ);
    if ((x - closestX) ** 2 + (z - closestZ) ** 2 < radius ** 2) return true;
  }
  return false;
}

function canMove(x, z, radius, vehicle = null, includeVehicles = true) {
  if (Math.abs(x) > WORLD_EDGE || Math.abs(z) > WORLD_EDGE) return false;
  if (collidesBuilding(x, z, radius)) return false;
  if (includeVehicles) {
    for (const other of cars) {
      if (other === vehicle || other.occupied) continue;
      const minimum = radius + other.radius - (vehicle ? 1.4 : 2.1);
      if ((x - other.position.x) ** 2 + (z - other.position.z) ** 2 < minimum ** 2) return false;
    }
  }
  return true;
}

function isOnRoad(x, z) {
  return ROAD_LINES.some((line) => Math.abs(x - line) < TILE * 0.68 || Math.abs(z - line) < TILE * 0.68);
}

function getActorPosition() {
  return player.car ? player.car.position : player.position;
}

function showToast(message, seconds = 2.7) {
  toast.textContent = message;
  toast.classList.add('show');
  toastSeconds = seconds;
}

function findNearbyCar(maxDistance = 8) {
  let nearest = null;
  let nearestDistance = maxDistance;
  for (const vehicle of cars) {
    if (vehicle.kind === 'police' || vehicle.occupied) continue;
    if (vehicle.kind === 'traffic' && Math.abs(vehicle.speed) > 9) continue;
    const d = player.position.distanceTo(vehicle.position);
    if (d < nearestDistance) { nearestDistance = d; nearest = vehicle; }
  }
  return nearest;
}

function interact() {
  if (!started) return;
  if (player.car) {
    const vehicle = player.car;
    const offset = new THREE.Vector3(-Math.cos(vehicle.yaw) * 5.4, 0, Math.sin(vehicle.yaw) * 5.4);
    const exitPosition = vehicle.position.clone().add(offset);
    if (!canMove(exitPosition.x, exitPosition.z, 0.75, null, false)) {
      offset.multiplyScalar(-1);
      exitPosition.copy(vehicle.position).add(offset);
    }
    player.position.copy(exitPosition);
    player.yaw = vehicle.yaw;
    vehicle.occupied = false;
    vehicle.speed = 0;
    vehicle.moving = false;
    vehicle.kind = 'parked';
    player.car = null;
    playerModel.visible = true;
    $('vehicle-tag').hidden = true;
    activePlayerAction = playCharacterAnimation(playerMixer, playerClips, 'idle', activePlayerAction);
    showToast('Araçtan indin');
    return;
  }
  const car = findNearbyCar();
  if (car) {
    car.occupied = true;
    car.moving = false;
    car.kind = 'player';
    car.stolen = true;
    player.car = car;
    playerModel.visible = false;
    $('vehicle-tag').hidden = false;
    $('vehicle-name').textContent = car.model.toUpperCase().replaceAll('-', ' ');
    if (car.model !== 'taxi' && !car.everStolen) {
      car.everStolen = true;
      setWanted(Math.max(1, wanted));
      showToast('Araç alındı · polis telsizine düştün');
    } else {
      showToast('Araca bindin');
    }
    return;
  }
  const actor = player.position;
  const parcel = mission.parcels.find((item) => !item.found && actor.distanceTo(item.position) < 8);
  if (parcel) { collectParcel(parcel); return; }
  if (mission.parcels.every((item) => item.found) && actor.distanceTo(mission.safehouse) < 12) finishMission();
}

function collectParcel(parcel) {
  if (parcel.found) return;
  parcel.found = true;
  parcel.group.visible = false;
  player.cash += 750;
  showToast('Kaset bulundu · +$750');
  updateMissionUI();
}

function finishMission() {
  if (missionComplete) return;
  missionComplete = true;
  player.cash += 3500;
  $('mission-title').textContent = 'İş tamamlandı';
  $('mission-copy').textContent = 'Kasetler iskelede güvende. Şehirde yeni bir gece başlıyor.';
  $('objective-text').textContent = 'Serbest dolaşım';
  showToast('Görev tamamlandı · +$3,500', 4);
}

function updateMissionUI() {
  const found = mission.parcels.filter((item) => item.found).length;
  $('objective-text').textContent = found === mission.parcels.length ? 'İskeledeki güvenli eve dön' : `Kayıp kasetleri bul · ${found} / ${mission.parcels.length}`;
}

function actorTarget() {
  return player.car ? player.car.position : player.position;
}

function moveTraffic(vehicle, dt) {
  if (vehicle.occupied) return;
  const low = WORLD_MIN + 15;
  const high = -WORLD_MIN - 15;
  if (vehicle.routeAxis === 'x') {
    vehicle.position.x += vehicle.routeDirection * vehicle.speed * dt;
    if (vehicle.position.x > high) vehicle.position.x = low;
    if (vehicle.position.x < low) vehicle.position.x = high;
    vehicle.yaw = vehicle.routeDirection > 0 ? Math.PI / 2 : -Math.PI / 2;
  } else {
    vehicle.position.z += vehicle.routeDirection * vehicle.speed * dt;
    if (vehicle.position.z > high) vehicle.position.z = low;
    if (vehicle.position.z < low) vehicle.position.z = high;
    vehicle.yaw = vehicle.routeDirection > 0 ? 0 : Math.PI;
  }
  vehicle.root.position.copy(vehicle.position);
  vehicle.root.rotation.y = vehicle.yaw;
}

function updateCops(dt, elapsed) {
  const target = actorTarget();
  for (const cop of cops) {
    cop.routeTimer -= dt;
    if (cop.routeTimer <= 0) {
      cop.route = findRoadRoute(nearestRoadNode(cop.position), nearestRoadNode(target));
      cop.routeTimer = 0.9;
    }
    while (cop.route.length && Math.hypot(cop.route[0].x - cop.position.x, cop.route[0].z - cop.position.z) < 5) cop.route.shift();
    const routeTarget = cop.route.length ? new THREE.Vector3(cop.route[0].x, 0, cop.route[0].z) : target;
    if (!cop.route.length && Math.hypot(target.x - cop.position.x, target.z - cop.position.z) > 15) {
      const nearest = nearestRoadNode(target);
      routeTarget.set(nearest.x, 0, nearest.z);
    }
    const dx = routeTarget.x - cop.position.x;
    const dz = routeTarget.z - cop.position.z;
    const desired = Math.atan2(dx, dz);
    let delta = THREE.MathUtils.euclideanModulo(desired - cop.yaw + Math.PI, Math.PI * 2) - Math.PI;
    cop.yaw += clamp(delta, -dt * 1.8, dt * 1.8);
    cop.speed = THREE.MathUtils.damp(cop.speed, 18.5, 1.7, dt);
    const nx = cop.position.x + Math.sin(cop.yaw) * cop.speed * dt;
    const nz = cop.position.z + Math.cos(cop.yaw) * cop.speed * dt;
    if (canMove(nx, nz, cop.radius, cop, false)) cop.position.set(nx, 0, nz);
    else cop.speed *= 0.45;
    cop.root.position.copy(cop.position);
    cop.root.rotation.y = cop.yaw;
    cop.sirenLights?.forEach((light, index) => { light.intensity = 32 + Math.max(0, Math.sin(elapsed * 9 + index * Math.PI)) * 65; });
  }
  if (wanted) {
    const close = cops.some((cop) => cop.position.distanceTo(target) < 34);
    escapeSeconds = close ? 0 : escapeSeconds + dt;
    if (escapeSeconds > 20) {
      setWanted(wanted - 1);
      escapeSeconds = 0;
      showToast('Polis takibi zayıfladı');
    }
    if (cops.some((cop) => cop.position.distanceTo(target) < 5.3)) arrestSeconds += dt;
    else arrestSeconds = Math.max(0, arrestSeconds - dt * 0.45);
    if (arrestSeconds > 3.2) {
      player.cash = Math.max(0, player.cash - 500);
      player.health = 100;
      player.position.copy(mission.safehouse);
      player.yaw = 0.42;
      if (player.car) {
        player.car.occupied = false;
        player.car.kind = 'parked';
        player.car.speed = 0;
        player.car = null;
        playerModel.visible = true;
        $('vehicle-tag').hidden = true;
      }
      playerModel.position.copy(player.position);
      playerModel.rotation.y = player.yaw;
      setWanted(0);
      arrestSeconds = 0;
      showToast('Yakalandın · $500 ceza', 4);
    }
  }
}

function resolveVehicle(vehicle, nextX, nextZ) {
  if (!canMove(nextX, nextZ, vehicle.radius, vehicle, true)) {
    vehicle.speed *= -0.19;
    if (vehicle.occupied) player.health = Math.max(8, player.health - 1.2);
    return false;
  }
  vehicle.position.set(nextX, 0, nextZ);
  return true;
}

function updateVehicle(dt) {
  const vehicle = player.car;
  if (!vehicle) return;
  const forward = input.has('w') || input.has('arrowup');
  const reverse = input.has('s') || input.has('arrowdown');
  const steer = (input.has('d') || input.has('arrowright') ? 1 : 0) - (input.has('a') || input.has('arrowleft') ? 1 : 0);
  const braking = input.has(' ') || input.has('space');
  if (forward) vehicle.speed = Math.min(34, vehicle.speed + 16 * dt);
  else if (reverse) vehicle.speed = Math.max(-10, vehicle.speed - 12 * dt);
  else vehicle.speed = THREE.MathUtils.damp(vehicle.speed, 0, 1.05, dt);
  if (braking) vehicle.speed = THREE.MathUtils.damp(vehicle.speed, 0, 7.8, dt);
  if (!isOnRoad(vehicle.position.x, vehicle.position.z)) vehicle.speed = clamp(vehicle.speed, -12, 17);
  vehicle.yaw += steer * dt * (0.62 + Math.min(Math.abs(vehicle.speed) * 0.046, 1.2)) * Math.sign(vehicle.speed || 1);
  const nx = vehicle.position.x + Math.sin(vehicle.yaw) * vehicle.speed * dt;
  const nz = vehicle.position.z + Math.cos(vehicle.yaw) * vehicle.speed * dt;
  resolveVehicle(vehicle, nx, nz);
  vehicle.root.position.copy(vehicle.position);
  vehicle.root.rotation.y = vehicle.yaw;
}

function updatePlayer(dt) {
  const forward = input.has('w') || input.has('arrowup');
  const backward = input.has('s') || input.has('arrowdown');
  const left = input.has('a') || input.has('arrowleft');
  const right = input.has('d') || input.has('arrowright');
  const turning = Number(right) - Number(left);
  if (player.car) {
    updateVehicle(dt);
    return;
  }
  if (turning) player.yaw += turning * dt * 2.55;
  const moving = forward || backward;
  const sprinting = moving && input.has('shift');
  const speed = sprinting ? player.sprintSpeed : player.walkSpeed;
  const direction = backward && !forward ? -1 : 1;
  if (moving) {
    const nx = player.position.x + Math.sin(player.yaw) * speed * dt * direction;
    const nz = player.position.z + Math.cos(player.yaw) * speed * dt * direction;
    if (canMove(nx, nz, 0.78, null, true)) player.position.set(nx, 0, nz);
  }
  playerModel.position.copy(player.position);
  playerModel.rotation.y = player.yaw;
  activePlayerAction = playCharacterAnimation(playerMixer, playerClips, sprinting ? 'sprint' : moving ? 'walk' : 'idle', activePlayerAction);
  playerMixer.update(dt);
  playerModel.position.x = player.position.x;
  playerModel.position.z = player.position.z;
}

function updatePedestrians(dt) {
  for (const ped of pedestrians) {
    ped.timer -= dt;
    if (ped.timer <= 0) {
      ped.timer = 2.2 + Math.random() * 5;
      ped.direction += (Math.random() - 0.5) * 2.2;
      ped.speed = Math.random() < 0.32 ? 0.14 : 0.38 + Math.random() * 0.35;
      ped.action = playCharacterAnimation(ped.mixer, ped.clips, ped.speed < 0.2 ? 'idle' : 'walk', ped.action);
    }
    if (ped.speed > 0.2) {
      const nx = ped.root.position.x + Math.sin(ped.direction) * ped.speed * dt;
      const nz = ped.root.position.z + Math.cos(ped.direction) * ped.speed * dt;
      if (Math.hypot(nx - ped.origin.x, nz - ped.origin.z) < 10 && !collidesBuilding(nx, nz, 0.5)) {
        ped.root.position.x = nx;
        ped.root.position.z = nz;
        ped.root.rotation.y = ped.direction;
      } else {
        ped.direction += Math.PI * (0.6 + Math.random() * 0.5);
      }
    }
    ped.mixer.update(dt);
  }
}

function updatePickups(elapsed) {
  for (const item of mission.parcels) {
    if (item.found) continue;
    const group = item.group;
    group.position.y = Math.sin(elapsed * 2.2 + item.position.x * 0.03) * 0.28;
    item.ring.rotation.z = elapsed * 0.55;
    const actor = getActorPosition();
    if (actor.distanceTo(item.position) < 6.1) collectParcel(item);
  }
  mission.safeGlow.material.emissiveIntensity = 0.9 + Math.sin(elapsed * 2) * 0.23;
  if (!missionComplete && mission.parcels.every((item) => item.found) && getActorPosition().distanceTo(mission.safehouse) < 10) finishMission();
}

function updateStreetLamps(elapsed) {
  for (const lamp of streetLamps) {
    lamp.light.intensity = 58 + Math.sin(elapsed * 0.9 + lamp.root.position.x * 0.02) * 3;
  }
}

function updateHud(dt) {
  $('cash').textContent = `$${Math.floor(player.cash).toLocaleString('en-US')}`;
  $('health-fill').style.width = `${player.health}%`;
  const actor = getActorPosition();
  $('district').textContent = actor.x < -130 && actor.z < -130 ? 'İskele Mahallesi' : actor.x > 130 && actor.z > 130 ? 'Doğu Yakası' : Math.abs(actor.x) < 130 && Math.abs(actor.z) < 130 ? 'Kıyı Merkezi' : 'Sahil Yolu';
  const speed = player.car ? Math.round(Math.abs(player.car.speed) * 3.6) : 0;
  $('speed').textContent = speed.toString().padStart(2, '0');
  $('speed-card').hidden = !player.car;
  const nearbyCar = !player.car && findNearbyCar(8);
  $('action-hint').hidden = !(nearbyCar || player.car);
  $('action-hint').textContent = player.car ? 'E  ·  Araçtan in' : nearbyCar ? 'E  ·  Araca bin' : '';
  if (toastSeconds > 0) {
    toastSeconds -= dt;
    if (toastSeconds <= 0) toast.classList.remove('show');
  }
  updateWantedUI();
  drawMiniMap();
}

function drawMiniMap() {
  const canvas = $('map');
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  const scale = size / WORLD_SIZE;
  const mapPoint = (x, z) => ({ x: (x - WORLD_MIN) * scale, y: (z - WORLD_MIN) * scale });
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#345047';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#313d43';
  for (const line of ROAD_LINES) {
    const p = mapPoint(line, line);
    ctx.fillRect(p.x - TILE * scale / 2, 0, TILE * scale, size);
    ctx.fillRect(0, p.y - TILE * scale / 2, size, TILE * scale);
  }
  ctx.fillStyle = 'rgba(204,203,182,.72)';
  for (const b of city.mapBuildings) {
    ctx.fillRect((b.minX - WORLD_MIN) * scale, (b.minZ - WORLD_MIN) * scale, (b.maxX - b.minX) * scale, (b.maxZ - b.minZ) * scale);
  }
  for (const item of mission.parcels) {
    if (item.found) continue;
    const p = mapPoint(item.position.x, item.position.z);
    ctx.fillStyle = '#6ee0bd';
    ctx.beginPath(); ctx.arc(p.x, p.y, 3.4, 0, Math.PI * 2); ctx.fill();
  }
  const home = mapPoint(mission.safehouse.x, mission.safehouse.z);
  ctx.fillStyle = '#ffca79'; ctx.beginPath(); ctx.arc(home.x, home.y, 3.5, 0, Math.PI * 2); ctx.fill();
  for (const cop of cops) {
    const p = mapPoint(cop.position.x, cop.position.z);
    ctx.fillStyle = '#ff6178'; ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  const actor = player.car || { position: player.position, yaw: player.yaw };
  const p = mapPoint(actor.position.x, actor.position.z);
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(-actor.yaw);
  ctx.fillStyle = '#f5f4e9'; ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.restore();
}

function updateCamera(dt) {
  const actor = player.car || { position: player.position, yaw: player.yaw };
  const followYaw = actor.yaw + cameraOrbit;
  const distance = player.car ? cameraDistance + 3.2 : cameraDistance;
  const height = player.car ? 7.4 : 6.7;
  const desired = new THREE.Vector3(
    actor.position.x - Math.sin(followYaw) * distance,
    actor.position.y + height,
    actor.position.z - Math.cos(followYaw) * distance,
  );
  camera.position.lerp(desired, 1 - Math.exp(-dt * 5.4));
  camera.lookAt(actor.position.x, actor.position.y + (player.car ? 1.4 : 1.0), actor.position.z);
}

function update(dt, elapsed) {
  if (!started) return;
  updatePlayer(dt);
  for (const vehicle of cars) {
    if (vehicle.kind === 'traffic' && !vehicle.occupied) moveTraffic(vehicle, dt);
    vehicle.mixer?.update(dt);
  }
  updatePedestrians(dt);
  updateCops(dt, elapsed);
  updatePickups(elapsed);
  updateStreetLamps(elapsed);
  updateCamera(dt);
  updateHud(dt);

  frameSeconds += dt;
  frameCount++;
  if (frameSeconds >= 0.5) {
    fps = Math.round(frameCount / frameSeconds);
    $('fps').textContent = `${fps} FPS`;
    frameSeconds = 0;
    frameCount = 0;
  }
}

function setCameraResize() {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.45));
  renderer.setSize(width, height, false);
}

function wireInputs() {
  window.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
    input.add(key);
    if (key === 'e' && !event.repeat) interact();
    if ((key === 'enter' || key === ' ') && !started && !$('start').disabled) startGame();
    if (key === 'escape' && started) cameraOrbit = 0;
  });
  window.addEventListener('keyup', (event) => input.delete(event.key.toLowerCase()));
  window.addEventListener('blur', () => input.clear());
  $('start').addEventListener('click', startGame);
  $('credits-open').addEventListener('click', () => $('credits').showModal());
  $('credits-close').addEventListener('click', () => $('credits').close());
  $('credits').addEventListener('click', (event) => { if (event.target === $('credits')) $('credits').close(); });

  let pointerDown = false;
  let previousX = 0;
  let previousY = 0;
  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !started) return;
    pointerDown = true;
    previousX = event.clientX;
    previousY = event.clientY;
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!pointerDown) return;
    cameraOrbit = clamp(cameraOrbit - (event.clientX - previousX) * 0.005, -Math.PI * 0.8, Math.PI * 0.8);
    cameraDistance = clamp(cameraDistance + (event.clientY - previousY) * 0.035, 9, 22);
    previousX = event.clientX;
    previousY = event.clientY;
  });
  viewport.addEventListener('pointerup', () => { pointerDown = false; });
  viewport.addEventListener('pointercancel', () => { pointerDown = false; });
  viewport.addEventListener('wheel', (event) => { cameraDistance = clamp(cameraDistance + event.deltaY * 0.008, 9, 22); }, { passive: true });

  document.querySelectorAll('[data-key]').forEach((button) => {
    const key = button.dataset.key;
    const down = (event) => { event.preventDefault(); input.add(key); if (key === 'e') interact(); };
    const up = (event) => { event.preventDefault(); input.delete(key); };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('pointerleave', up);
  });
  window.addEventListener('resize', setCameraResize);
}

function startGame() {
  if (started) return;
  started = true;
  $('intro').classList.add('hidden');
  document.body.classList.add('playing');
  viewport.focus?.();
  showToast('Gece senin · iskele sokağından çık');
}

async function boot() {
  try {
    renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.45));
    renderer.setSize(viewport.clientWidth, viewport.clientHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    renderer.domElement.id = 'game-canvas';
    renderer.domElement.setAttribute('aria-label', 'GTA7 Kıyı Şehri 3D oyun alanı');
    viewport.appendChild(renderer.domElement);
    await renderer.init();

    addWorld();
    camera = new THREE.PerspectiveCamera(59, viewport.clientWidth / Math.max(viewport.clientHeight, 1), 0.1, 1400);
    await loadAllAssets();
    createPlayer();
    buildCity();
    makeRoadGraph();
    makeParkedCars();
    makeTraffic();
    makePedestrians();
    makePickups();
    setCameraResize();
    $('start').textContent = 'Şehre gir';
    $('start').disabled = false;
    const webgpuActive = renderer.backend?.isWebGPUBackend || renderer.backend?.constructor?.name === 'WebGPUBackend';
    $('gpu-mode').textContent = webgpuActive ? 'WEBGPU' : 'WEBGL2 FALLBACK';
    loadLabel.textContent = 'Şehir hazır';
    loadFill.style.width = '100%';
    setTimeout(() => { loadingPanel.classList.add('loaded'); }, 260);
    renderer.setAnimationLoop((time) => {
      const dt = Math.min(clock.getDelta(), 0.045);
      update(dt, time * 0.001);
      renderer.render(scene, camera);
    });
    drawMiniMap();
  } catch (error) {
    console.error(error);
    showFatal(`Şehir başlatılamadı: ${error?.message || error}. Yerel sunucuyu kullanıp WebGPU destekli güncel tarayıcıda aç.`);
  }
}

$('start').disabled = true;
wireInputs();
boot();

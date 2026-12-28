let camera, scene, renderer, controls;
let reticle, hitTestSource = null, hitTestSourceRequested = false;
let selectedSceneUrl = '';
let placedScene = null, isPlacing = false, giftModel = null;
let gifts = [];
let isFallbackMode = false;
let gameActive = false, score = 0, timeLeft = 20;
let spawnInterval, timerInterval;

const loader = new THREE.GLTFLoader();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const clock = new THREE.Clock();

// Предзагрузка модели подарка
loader.load('gift.glb', (gltf) => {
    giftModel = gltf.scene;
}, undefined, (err) => {
    console.warn('Не удалось загрузить gift.glb, будет использован куб:', err);
});

// Привязываем кнопки меню после загрузки страницы
document.getElementById('btn-scene1').addEventListener('click', () => startAR('scene1.glb'));
document.getElementById('btn-scene2').addEventListener('click', () => startAR('scene2.glb'));

async function startAR(url) {
    selectedSceneUrl = url;
    document.getElementById('menu-screen').classList.add('hidden');
    document.getElementById('hint').classList.remove('hidden');

    try {
        if (navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')) {
            await initWebXR();
        } else {
            await initFallbackAR();
        }
    } catch (e) {
        console.warn('WebXR недоступен, запуск режима камеры:', e);
        await initFallbackAR();
    }
}

function initBaseScene() {
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 20);

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xbbbbff, 1.5);
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(2, 5, 3);
    scene.add(dirLight);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputEncoding = THREE.sRGBEncoding;
    document.body.appendChild(renderer.domElement);

    window.addEventListener('pointerdown', onScreenTap);
    window.addEventListener('resize', onWindowResize);
}

function onWindowResize() {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

// --- РЕЖИМ 1: WebXR (Android Chrome) ---
async function initWebXR() {
    initBaseScene();
    renderer.xr.enabled = true;

    reticle = new THREE.Mesh(
        new THREE.RingGeometry(0.12, 0.15, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x00ff00 })
    );
    reticle.matrixAutoUpdate = false;
    reticle.visible = false;
    scene.add(reticle);

    const session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['hit-test'],
        optionalFeatures: ['dom-overlay'],
        domOverlay: { root: document.body }
    });

    session.addEventListener('end', () => {
        hitTestSourceRequested = false;
        hitTestSource = null;
    });

    renderer.xr.setSession(session);
    renderer.setAnimationLoop(renderWebXR);
}

// --- РЕЖИМ 2: Фоллбэк (iOS Safari) ---
async function initFallbackAR() {
    isFallbackMode = true;
    initBaseScene();

    // Запрос доступа к гироскопу на iOS 13+ (строго внутри клика по кнопке!)
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        try {
            const response = await DeviceOrientationEvent.requestPermission();
            if (response === 'granted') {
                controls = new THREE.DeviceOrientationControls(camera);
            }
        } catch (e) {
            console.warn('Доступ к гироскопу отклонён:', e);
        }
    } else if ('DeviceOrientationEvent' in window) {
        controls = new THREE.DeviceOrientationControls(camera);
    }

    // Включаем заднюю камеру на фон
    try {
        const video = document.getElementById('video-bg');
        video.style.display = 'block';
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' },
            audio: false
        });
        video.srcObject = stream;
        await video.play();
    } catch (e) {
        alert('Не удалось включить камеру. Проверьте, что сайт открыт по HTTPS и доступ к камере разрешён.');
    }

    document.getElementById('hint').innerText = 'Наведите камеру перед собой и тапните, чтобы поставить сцену';
    renderer.setAnimationLoop(renderFallback);
}

// --- Обработка тапов по экрану ---
function onScreenTap(event) {
    if (!placedScene && !isPlacing) {
        if (!isFallbackMode && reticle && reticle.visible) {
            const hitPos = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
            placeModelAt(hitPos);
            reticle.visible = false;
        } else if (isFallbackMode) {
            const dir = new THREE.Vector3(0, 0, -2).applyQuaternion(camera.quaternion);
            dir.y = -0.7;
            placeModelAt(dir);
        }
        return;
    }

    if (gameActive) {
        pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
        pointer.y = -(event.clientY / window.innerHeight) * 2 + 1;

        raycaster.setFromCamera(pointer, camera);
        const intersects = raycaster.intersectObjects(gifts, true);

        if (intersects.length > 0) {
            let hitObj = intersects[0].object;
            while (hitObj.parent && !gifts.includes(hitObj)) {
                hitObj = hitObj.parent;
            }

            if (gifts.includes(hitObj)) {
                scene.remove(hitObj);
                gifts = gifts.filter(g => g !== hitObj);
                score++;
                document.getElementById('score').innerText = score;
            }
        }
    }
}

function placeModelAt(position) {
    isPlacing = true;
    document.getElementById('hint').innerText = 'Загрузка сцены...';

    loader.load(selectedSceneUrl, (gltf) => {
        placedScene = gltf.scene;
        placedScene.position.copy(position);
        scene.add(placedScene);

        document.getElementById('hint').classList.add('hidden');
        isPlacing = false;
        startGame();
    }, undefined, (err) => {
        console.error('Ошибка загрузки сцены:', err);
        // Если файл .glb не найден, ставим зелёный конус-ёлку, чтобы игра не зависла
        const fallbackGeo = new THREE.ConeGeometry(0.4, 1.2, 16);
        const fallbackMat = new THREE.MeshStandardMaterial({ color: 0x2a9d8f });
        placedScene = new THREE.Mesh(fallbackGeo, fallbackMat);
        placedScene.position.copy(position);
        scene.add(placedScene);

        document.getElementById('hint').classList.add('hidden');
        isPlacing = false;
        startGame();
    });
}

// --- Игровой цикл (20 секунд) ---
function startGame() {
    gameActive = true;
    document.getElementById('hud').classList.remove('hidden');

    spawnInterval = setInterval(() => {
        if (!placedScene) return;

        let gift;
        if (giftModel) {
            gift = giftModel.clone();
        } else {
            // Резервный красный кубик, если gift.glb ещё не загрузился
            gift = new THREE.Mesh(
                new THREE.BoxGeometry(0.2, 0.2, 0.2),
                new THREE.MeshStandardMaterial({ color: 0xe63946 })
            );
        }

        const offsetX = (Math.random() - 0.5) * 1.6;
        const offsetZ = (Math.random() - 0.5) * 1.6;

        gift.position.set(
            placedScene.position.x + offsetX,
            placedScene.position.y + 2.0,
            placedScene.position.z + offsetZ
        );

        scene.add(gift);
        gifts.push(gift);
    }, 600);

    timerInterval = setInterval(() => {
        timeLeft--;
        document.getElementById('timer').innerText = timeLeft;
        if (timeLeft <= 0) endGame();
    }, 1000);
}

function updateGifts(delta) {
    if (!gameActive || !placedScene) return;

    for (let i = gifts.length - 1; i >= 0; i--) {
        const g = gifts[i];
        g.position.y -= 0.7 * delta;
        g.rotation.y += 1.5 * delta;

        if (g.position.y < placedScene.position.y - 0.2) {
            scene.remove(g);
            gifts.splice(i, 1);
        }
    }
}

function endGame() {
    gameActive = false;
    clearInterval(spawnInterval);
    clearInterval(timerInterval);

    gifts.forEach(g => scene.remove(g));
    gifts = [];

    document.getElementById('hud').classList.add('hidden');
    document.getElementById('final-score').innerText = score;
    document.getElementById('end-screen').classList.remove('hidden');
}

// --- Рендер-лупы ---
function renderWebXR(timestamp, frame) {
    const delta = clock.getDelta();

    if (frame && !placedScene) {
        const referenceSpace = renderer.xr.getReferenceSpace();
        const session = renderer.xr.getSession();

        if (!hitTestSourceRequested) {
            session.requestReferenceSpace('viewer').then((refSpace) => {
                session.requestHitTestSource({ space: refSpace }).then((source) => {
                    hitTestSource = source;
                });
            });
            hitTestSourceRequested = true;
        }

        if (hitTestSource) {
            const hitTestResults = frame.getHitTestResults(hitTestSource);
            if (hitTestResults.length > 0) {
                const hit = hitTestResults[0];
                reticle.visible = true;
                reticle.matrix.fromArray(hit.getPose(referenceSpace).transform.matrix);
            } else {
                reticle.visible = false;
            }
        }
    }

    updateGifts(delta);
    renderer.render(scene, camera);
}

function renderFallback() {
    const delta = clock.getDelta();
    if (controls) controls.update();
    updateGifts(delta);
    renderer.render(scene, camera);
}
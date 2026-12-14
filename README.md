# Interactive CAVE

가상 공간의 깊이를 움직이는 2×2 벽면으로 보여주는 디지털 트윈·실물 프로토타입입니다.

[디지털 트윈 열기](https://junghunwoo.github.io/interactive-cave/) · [ESP32 main.py](firmware/main.py) · [실제 센서 발행 루프](firmware/cave_integrated.py) · [전체 소스](https://github.com/junghunwoo/interactive-cave)

[최종 제출 링크 모음](SUBMISSION.md)

![Interactive CAVE 대표 화면 — 보드 없이 실행한 시뮬레이션](assets/project-overview.png)

*대표 이미지는 이 프로젝트 웹 코드로 렌더링한 시뮬레이션 화면입니다. 실물 부착 사진이 아닙니다.*

**실물 시연 영상:** [바로 재생하기 — 1분 25.6초](https://junghunwoo.github.io/interactive-cave/demo.html) · [MP4 원본](assets/media/interactive-cave-demo.mp4). 제작자가 촬영한 전체 과정과 실제 동작 시연입니다. [영상·사진 정보](docs/media.md)

## 1. 무엇을 만들었나

가상 공간의 물체 표면을 샘플링해 작은 벽면 네 장의 돌출량으로 대응시키는 Interactive CAVE를 만들었습니다.<br>
ESP32-S3·MPU6050·PCA9685·SG90 네 개를 연결해 머리의 상대 회전을 웹에 반영하고 패널 목표를 실물에 전달합니다.<br>
웹에서는 같은 장면을 2×2 프로토타입과 30×30 비교 화면으로 보고, 3인칭·눈 시점에서 움직일 수 있습니다.<br>
보드가 없는 관람자를 위해 USB나 브로커 연결 없이 동작하는 시뮬레이션 모드를 제공합니다.

## 2. 실생활 유용 기능

**가상 물체의 깊이 변화를 작은 실물 벽면과 화면으로 비교할 수 있어, 체험형 전시·공간 학습에서 표면의 높낮이를 이해하기 쉬워집니다.**

아바타가 이동하거나 카메라·머리의 방향을 바꾸면 A면 네 패널의 가상 목표 변위를 계산하고, 0~30mm를 600~2150µs로 정규화해 실제 서보에 전달합니다. 한 면 프로토타입이 현재 시선을 대표하도록 가이드·샘플링·투영 영상이 같은 HMD 회전 좌표계를 사용합니다.
MPU6050의 상대 회전은 머리 자세와 눈 시점에 반영합니다. 해상도 비교·보정 켬/끔·시점 전환은 같은 공간을 서로 다른 조건으로 확인하는 기능입니다.
현재 가상 mm와 실제 직선 스트로크의 선형 대응은 아직 측정 대상이며, 정밀 계측기로 사용하는 기능은 아닙니다.

## 3. 사용법

- **트윈 URL:** https://junghunwoo.github.io/interactive-cave/ (등록한 공개 주소 유지).
- **ESP32 발행기 진입점:** [firmware/main.py](firmware/main.py). [cave_integrated.py](firmware/cave_integrated.py)가 MPU 자세를 USB NDJSON으로 발행합니다.
- **실제 MQTT 발행·구독 중계:** [web/browser-bridge.mjs](web/browser-bridge.mjs). ESP32가 Wi-Fi로 직접 MQTT에 접속하는 구조가 아니라, 같은 페이지가 USB와 EMQX를 연결합니다.
- **실물 부착 사진:** 아래는 제작자가 촬영한 실제 조립·연결 사진입니다.

![실제 2×2 벽면, 서보 구동 기구, MPU6050와 디지털 트윈 화면](assets/hardware-attached.jpg)

### 보드 없이 체험

1. 트윈 페이지를 열면 **수동 체험 상태**로 시작합니다. MQTT 인증·USB·외부 모델 다운로드가 필요 없고, 머리는 자동 회전하지 않습니다.
2. WASD·방향키 또는 이동 버튼으로 움직이면 네 패널의 목표값이 바뀝니다. 머리 자세 카드의 회전 슬라이더와 **위치 · 보정** 옵션으로 시점 보정을 비교합니다.
3. 가상 공간·하드웨어 모니터·고해상도 CAVE 중 한 화면을 클릭하면 마우스로 회전하며 Esc로 잠금을 해제합니다. A/D는 해당 카메라 기준 좌우 이동이고, 가상 공간의 캐릭터는 카메라를 등지고 회전합니다.
4. 기존 맵에는 블록·원기둥·경사면·네 큐브·얇은 판·삼각/육각 기둥을 함께 배치했습니다. 보이지 않는 바깥 이동 경계는 없고 눈에 보이는 도형에는 충돌이 있습니다.
5. **디지털 트윈**을 누르면 준형 학생의 사색의 광장 스캔에서 분수 옆 보도 주변을 불러옵니다(약28MB, 첫 선택 시). 초기 버전보다 가로·세로 이동 폭을 각각50% 넓히고60만 Gaussian으로 주변 구조물을 더 보존했습니다. 표시 구역에서 길 양옆 구조물 가까이 이동·머리 회전·패널 반응을 시험합니다. **눈 시점**에서 더 잘 관찰할 수 있습니다. 이 장면은 축척·접촉 판정 검증 중으로 실물 출력은 잠겨 있습니다. [실험 범위·안정화 방법](docs/spz-pilot.md)

### 실물 연결

1. Chrome/Edge에서 페이지를 열고, 다른 프로그램이나 다른 탭의 COM 포트 사용을 종료합니다. [배선표](docs/hardware.md)를 확인합니다.
2. 상단 실물 연결의 EMQX **클라이언트 인증** 정보를 입력하고 **1. MQTT 연결**을 누릅니다. 비밀번호는 저장하지 않습니다.
3. **2. ESP32 USB 연결·시작**을 누르고 ESP32(COM6)를 직접 선택합니다. 페이지가 보드를 준비 상태로 돌리고 START를 보냅니다. PowerShell 실행은 필요 없습니다.
4. 3초 준비·10초 정지 교정 뒤 상단 **실물 연결**에서 추적 상태·교정·최근 수신·남은 시간·장치와 출력 OFF를 확인합니다. 연결 설정·원시값·로그·도움말도 같은 영역을 펼쳐 확인합니다.
5. 외부 서보5V를 인가한 뒤 우상단 **하드웨어 모니터 → 실물 출력 켜기**를 누릅니다. 출력 정지는 모터만 OFF, 전체 정지·USB 해제는 센서와 모터를 끝내고 포트를 반환합니다.

동작 중에는 이 탭을 표시해 둡니다. USB/MQTT 단절·탭 숨김·최대5분 도달 시 정지하며 자동 재시작하지 않습니다.
기본 출력은 OFF입니다. PWM OFF는 외부5V 물리 차단이 아니므로 이상 시 외부 모터 전원을 직접 차단합니다.

### 소스에서 다시 배포하기

저장소 전체를 복사해 정적 호스팅하면 루트 `index.html`과 `assets/`로 같은 트윈을 열 수 있습니다.
웹 편집 원본은 `web/`이며, Node.js 20 이상에서 `node tools/build-standalone.mjs`로 루트 HTML을 다시 만듭니다.
실물 연동만 HTTPS/localhost와 Web Serial 지원 브라우저가 필요합니다. [설치·재현 안내](docs/reproduce.md)

## 4. 구조

| 파일·폴더 | 역할 |
|---|---|
| `index.html` | 공개 URL의 배포용 단일 HTML. 편집 원본과 동일한 CSS/JS를 내장 |
| `demo.html`, `assets/media/interactive-cave-demo.mp4` | 로그인 없이 재생하는 실물 시연 페이지와 제작자 제공 원본 영상 |
| `assets/hardware-attached.jpg` | 제작자 제공 실제 조립·연결 사진 |
| `web/index.html`, `web/style.css` | 편집 가능한 페이지 구조·스타일 |
| `web/app.mjs`, `web/model.mjs`, `web/renderer.mjs` | 입력·장면 샘플링·패널 변위와 WebGL 렌더링 |
| `web/view-frame.mjs` | 눈을 중심으로 합성하는 HMD 좌우·상하·기울기 회전. 샘플링·투영·눈 시점에 공유 |
| `web/digital-twin.mjs`, `web/splat-renderer.mjs` | 지역 Gaussian 로딩·검증·거리장 깊이·이동 충돌·변화율 제한과 가우시안 렌더링 |
| `assets/sasaek/`, `tools/prepare_spz.py` | 사색의 광장 지역 축소 데이터·출처와 원본 SPZ 전처리 도구 |
| `web/pose.mjs`, `web/sensor-ui.mjs`, `web/face.mjs`, `web/head-data.mjs` | 자세 검증·표시 보정·수동 자세 조절·얼굴 메쉬 |
| `web/browser-bridge.mjs`, `web/mqtt.mjs`, `web/hardware.mjs` | 브라우저 USB↔MQTT, 연결·명령 검증·µs 정규화 |
| `firmware/main.py`, `firmware/cave_integrated.py` | ESP32 진입점, 센서 발행과 PCA 명령 처리·유한 세션 |
| `firmware/cave_imu.py`, `cave_imu_config.py`, `cave_imu_fusion.py` | MPU6050 읽기, 축·시간 설정, 교정과 쿼터니언 융합 |
| `firmware/cave_pca.py`, `cave_final_protocol.py` | 네 채널 일괄 PWM 쓰기·OFF 확인, 명령·출력 유지 시간 검사 |
| `tools/` | 배포 HTML 생성, 보드 업로드 도구, 선택 가능한 기존 Python 중계기 |
| `assets/`, `web/assets/` | 대표 화면, 고정 MQTT 라이브러리, 얼굴 GLB와 원본 라이선스 |
| `tests/`, `verification/` | 아카이브·구조·경로 검사와 검증 범위 기록 |

```mermaid
flowchart LR
  IMU[MPU6050] -->|I2C| ESP[ESP32 main.py]
  ESP -->|USB NDJSON| Bridge[페이지 USB 중계]
  Bridge -->|자세·상태 발행| Broker[EMQX]
  Broker -->|구독| Twin[웹 트윈]
  Twin -->|패널 목표| Broker
  Broker -->|명령 구독| Bridge
  Bridge -->|USB 명령| ESP
  ESP -->|I2C| PCA[PCA9685]
  PCA --> Servo[SG90 네 개]
```

### MQTT 토픽과 정규화

| 토픽 | 데이터 |
|---|---|
| `ipc/cave/v1/pose` | `ipc.cave.pose.v1`: MPU 상대 회전·교정 상태. 눈 XYZ는 null |
| `ipc/cave/v1/hardware/command` | ARM/TARGET/DISARM과 네 채널 목표 |
| `ipc/cave/v1/hardware/status` | 보드 상태·명령 적용 PWM·출력 OFF 확인 |
| `ipc/cave/v1/command`, `ipc/cave/v1/status` | 기존 모의 명령·응답용. 실제 모터 경로와 분리 |

정규화는 `pulseUs = round(600 + 1550 × clamp(targetMm / 30, 0, 1))`입니다.
0/15/30mm는 600/1375/2150µs에 대응합니다. 위 왼쪽·오른쪽은 CH0/1, 아래 왼쪽·오른쪽은 CH2/3입니다.
한 면2×2는 네 패널 모두0~30mm 범위를 사용합니다. 두 면 비교 화면에는 모서리의 패널 간 간섭 제한을 유지합니다. 좌우·상하·기울기를 YXZ 순서로 합성해 눈을 중심으로 회전시키며, 같은 기준을 눈 시점·패널 깊이·투영 영상에 적용합니다. 머리 회전으로 눈의 위치를 이동시키지는 않습니다. 미니어처의 프레임은 고정된 관찰 모형이며 영상 속 시선이 바뀝니다.
화면용·USB 중계용 MQTT 연결을 페이지 안에서 나눠 쓰며, 자세 최대4Hz·상태 최대1Hz·목표 최대4Hz로 발행합니다.
보드의 샘플 목표 간격은10ms이며 USB 자세 전송은10Hz입니다. 연속 송신 지연을 줄이도록 한 루프에서 자세·상태 중 한 프레임만 전송하고 긴 입력 명령을 분할 처리합니다.
retained·다른 보드 세션·중복/역순·750ms 유효기간 만료·범위 밖 명령을 거부합니다.

### 상태 판정 기준

| 표시·상태 | 기준 |
|---|---|
| 수동 체험 | 기본 상태. 이동·슬라이더로 직접 조작하며 자동 회전·USB·MQTT 연결 없음 |
| `calibrating` | 준비3초와 정지 교정10초. 교정 검사 실패 시 오류로 종료 |
| `tracking` | 교정 통과 후 유효한 상대 회전 데이터 생성 |
| 데이터 끊김 | 최근 자세 수신1초 초과 시 마지막 자세 고정 |
| 실물 출력 가능 | 최근 보드 상태2초 이내, `tracking`, PCA 정상, MQTT 연결 상태 |
| 출력 OFF | 기본 상태 또는 명시적 DISARM. 명령1.5초 단절도 OFF 후 재ARM 대기 |
| 전체 정지 | 준비·교정 포함300초, PC 확인5초 단절, STOP/처리 가능한 오류 |

화면의 PWM 값은 **명령·레지스터 확인값**이며 모터 각도나 패널 위치를 실제로 측정한 피드백이 아닙니다.

### 에셋·라이브러리 출처

- **SPZ 실험 자료:** **준형 학생이 제작한 교내 사색의 광장 스캔 `사색의광장.spz`**를 이용했습니다. 원본5,397,300개 중 시작점 주변600,000개를 전처리한 축소본으로 Gaussian 표시·이동·밀도 기반 패널 반응을 시험합니다. 원본196,292,295bytes는100MB 제한을 초과해 저장소에 포함하지 않았습니다. 원본 SH3 중 SH0 색상만 사용하므로 원본 뷰어와 완전히 같지는 않습니다. [출처·원본 식별 정보](docs/spz-source.md), [시험 구현](docs/spz-pilot.md).
- **얼굴 GLB:** Lee Perry-Smith / Infinite-Realities, *Infinite, 3D Head Scan*, CC BY3.0. [three.js r180 배포 출처](https://github.com/mrdoob/three.js/tree/r180/examples/models/gltf/LeePerrySmith), [로컬 원본·라이선스](assets/lee-perry-smith/ATTRIBUTION.md).
- 얼굴은 하단 절단·마감·좌표 변환·크기 정규화 후 `head-data.mjs`에 내장했습니다. 사용자 얼굴을 센서로 복원한 모델이 아닙니다. [변환 도구](tools/import_head_model.py).
- **MQTT.js 5.16.0:** MIT. [로컬 라이선스](assets/vendor/MQTT-LICENSE.md), [공식 npm 출처·고정 버전 해시](assets/vendor/MQTT-SOURCE.json). 런타임 CDN 다운로드를 요구하지 않습니다.
- WebGL은 브라우저 기본 API입니다. Node는 빌드용, Playwright 1.57.0은 개발 검사에만 사용합니다. [제3자 출처 정리](THIRD_PARTY_NOTICES.md)

`secrets.py`·인증서·비밀번호·원시 장치 로그는 저장소에 올리지 않습니다. 실물용 EMQX 계정은 채점 완료 안내 전까지 유지하고, 성적 산출이 끝났다는 안내 후 삭제하거나 비밀번호를 변경합니다. 보드 없는 시뮬레이션에는 계정이 필요 없습니다.

## 5. 알려진 한계

- IMU로 상대 회전만 추정하며 눈 XYZ는 미측정입니다. 절대 yaw 기준이 없어 드리프트할 수 있고, 장착 방향·정지 교정 상태에 영향을 받습니다.
- 가상0~30mm를 펄스 폭으로 대응시켰지만 실제 기구의 직선 변위·하중·채널별 끝값은 별도 검증 대상입니다. 구조물 시험 범위600~2150µs를 사용합니다.
- 실제 조립·센서 조작·웹 반영·패널 구동 과정은 제작자가 제공한 [실물 시연 영상](https://junghunwoo.github.io/interactive-cave/demo.html)에 기록했습니다. 장기 내구성·전원 여유·채널별 실제 변위는 별도 계측 대상입니다.
- 사색의 광장은 시작점 주변 시험 구현입니다. 반사면·빈 공간·얇은 형상은 누락될 수 있고, 가까운 Gaussian은 번짐·빈틈이 보일 수 있습니다. 밀도에서 만든 거리장은 정확한 실측 메시가 아니며 실제 축척·지면·접촉면의 추가 검증이 필요합니다. SPZ 모드 실물 출력은 잠겨 있습니다. [세부 제한](docs/spz-pilot.md)

**짝 보완:** 군혁 학생의 피드백을 반영하여 다양한 물체를 시험할 수 있도록 기존 맵에 블록·원기둥·경사면·네 큐브·얇은 판·다각 기둥을 함께 구성했습니다.<br>
기현 학생의 피드백을 반영하여 실제 하드웨어의 구현 범위를 **한 면의2×2 벽면**으로 축소했습니다. 고해상도 CAVE는 웹 비교 화면으로 유지합니다.<br>
전달받은 두 피드백은 모두 반영했으며 미반영 항목은 없습니다.

## 6. 생성형 AI 사용 내역

OpenAI ChatGPT/Codex를 사용해 웹 UI·WebGL 렌더링, MicroPython 센서/PCA 코드, USB·MQTT 중계, 테스트와 README 초안을 작성·수정했습니다.<br>
요구사항 결정, 실물 조립·배선, 동작 범위 관찰·실기기 검증과 시연 영상 촬영은 제작자가 담당하며, 검증 전 항목은 완료로 적지 않았습니다.<br>
얼굴 GLB와 사색의 광장 SPZ는 출처를 명시한 스캔 자료이며 AI 생성물이 아닙니다. 대표 화면은 자체 시뮬레이션 캡처이고, 실물 사진·영상은 제작자가 촬영해 제공했습니다.

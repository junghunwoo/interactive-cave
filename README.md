# Interactive CAVE

가상 공간의 깊이를 움직이는 2×2 벽면으로 보여주는 디지털 트윈·실물 프로토타입입니다.

[디지털 트윈 열기](https://junghunwoo.github.io/interactive-cave/) · [ESP32 main.py](firmware/main.py) · [실제 센서 발행 루프](firmware/cave_integrated.py) · [전체 소스](https://github.com/junghunwoo/interactive-cave)

![Interactive CAVE 대표 화면 — 보드 없이 실행한 시뮬레이션](assets/project-overview.png)

*대표 이미지는 이 프로젝트 웹 코드로 렌더링한 시뮬레이션 화면입니다. 실물 부착 사진이 아닙니다.*

**시연 영상:** 제작자가 실기기 최종 검증 후 1~2분 영상으로 촬영할 예정이며, 재생 가능한 링크는 촬영 후 추가합니다. [영상·사진 추가 위치](docs/media.md)

## 1. 무엇을 만들었나

가상 공간의 물체 표면을 샘플링해 작은 벽면 네 장의 돌출량으로 대응시키는 Interactive CAVE를 만들었습니다.<br>
ESP32-S3·MPU6050·PCA9685·SG90 네 개를 연결해 머리의 상대 회전을 웹에 반영하고 패널 목표를 실물에 전달합니다.<br>
웹에서는 같은 장면을 2×2 프로토타입과 30×30 비교 화면으로 보고, 3인칭·눈 시점에서 움직일 수 있습니다.<br>
보드가 없는 관람자를 위해 USB나 브로커 연결 없이 동작하는 시뮬레이션 모드를 제공합니다.

## 2. 실생활 유용 기능

**가상 물체의 깊이 변화를 작은 실물 벽면과 화면으로 비교할 수 있어, 체험형 전시·공간 학습에서 표면의 높낮이를 이해하기 쉬워집니다.**

아바타가 이동하면 A면 네 패널의 가상 목표 변위를 계산하고, 0~30mm를 600~2150µs로 정규화해 실제 서보에 전달합니다.
MPU6050의 상대 회전은 머리 자세와 눈 시점에 반영합니다. 해상도 비교·보정 켬/끔·시점 전환은 같은 공간을 서로 다른 조건으로 확인하는 기능입니다.
현재 가상 mm와 실제 직선 스트로크의 선형 대응은 아직 측정 대상이며, 정밀 계측기로 사용하는 기능은 아닙니다.

## 3. 사용법

- **트윈 URL:** https://junghunwoo.github.io/interactive-cave/ (등록한 공개 주소 유지).
- **ESP32 발행기 진입점:** [firmware/main.py](firmware/main.py). [cave_integrated.py](firmware/cave_integrated.py)가 MPU 자세를 USB NDJSON으로 발행합니다.
- **실제 MQTT 발행·구독 중계:** [web/browser-bridge.mjs](web/browser-bridge.mjs). ESP32가 Wi-Fi로 직접 MQTT에 접속하는 구조가 아니라, 같은 페이지가 USB와 EMQX를 연결합니다.
- **실물 부착 사진:** 아직 촬영 전입니다. 제작자의 사진을 받은 뒤 이 항목에 1장을 추가할 예정입니다. 조립 렌더를 실물 사진으로 대신 표시하지 않습니다.

### 보드 없이 체험

1. 트윈 페이지를 열고 **보드 없이 시뮬레이션**을 누릅니다. MQTT 인증·USB·외부 모델 다운로드가 필요 없습니다.
2. 머리 자세의 모의 데이터가 즉시 반영됩니다. WASD·방향키 또는 화면의 이동 버튼으로 움직이면 네 패널과 목표 PWM 값이 바뀝니다.
3. 기존 맵/패널 큐브, 3인칭/눈 시점, 보정 켬/끔을 비교합니다. 얼굴 외 네 화면을 클릭하면 마우스로 회전하며 Esc로 잠금을 해제합니다.
4. **시뮬레이션 정지**로 멈춥니다. 최대 5분 후에도 종료합니다. 시뮬레이션 중에는 USB·모터 명령을 보내지 않습니다.

### 실물 연결

1. Chrome/Edge에서 페이지를 열고, 다른 프로그램이나 다른 탭의 COM 포트 사용을 종료합니다. [배선표](docs/hardware.md)를 확인합니다.
2. 상단 실물 연결의 EMQX **클라이언트 인증** 정보를 입력하고 **1. MQTT 연결**을 누릅니다. 비밀번호는 저장하지 않습니다.
3. **2. ESP32 USB 연결·시작**을 누르고 ESP32(COM6)를 직접 선택합니다. 페이지가 보드를 준비 상태로 돌리고 START를 보냅니다. PowerShell 실행은 필요 없습니다.
4. 3초 준비·10초 정지 교정 뒤 `tracking`과 출력 OFF를 확인합니다.
5. 외부 서보5V를 인가한 뒤 우하단 **실물 출력 켜기**를 누릅니다. 출력 정지는 모터만 OFF, 전체 정지·USB 해제는 센서와 모터를 끝내고 포트를 반환합니다.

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
| `web/index.html`, `web/style.css` | 편집 가능한 페이지 구조·스타일 |
| `web/app.mjs`, `web/model.mjs`, `web/renderer.mjs` | 입력·장면 샘플링·패널 변위와 WebGL 렌더링 |
| `web/pose.mjs`, `web/sensor-ui.mjs`, `web/face.mjs`, `web/head-data.mjs` | 자세 검증·표시 보정·보드 없는 모의 데이터·얼굴 메쉬 |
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
화면용·USB 중계용 MQTT 연결을 페이지 안에서 나눠 쓰며, 자세 최대4Hz·상태 최대1Hz·목표 최대4Hz로 발행합니다.
보드의 샘플 목표 간격은10ms이며 USB 자세 전송은10Hz입니다. 연속 송신 지연을 줄이도록 한 루프에서 자세·상태 중 한 프레임만 전송하고 긴 입력 명령을 분할 처리합니다.
retained·다른 보드 세션·중복/역순·750ms 유효기간 만료·범위 밖 명령을 거부합니다.

### 상태 판정 기준

| 표시·상태 | 기준 |
|---|---|
| 시뮬레이션 | 브라우저가 모의 자세를 생성. 실물 출력 비활성 |
| `calibrating` | 준비3초와 정지 교정10초. 교정 검사 실패 시 오류로 종료 |
| `tracking` | 교정 통과 후 유효한 상대 회전 데이터 생성 |
| 데이터 끊김 | 최근 자세 수신1초 초과 시 마지막 자세 고정 |
| 실물 출력 가능 | 최근 보드 상태2초 이내, `tracking`, PCA 정상, MQTT 연결 상태 |
| 출력 OFF | 기본 상태 또는 명시적 DISARM. 명령1.5초 단절도 OFF 후 재ARM 대기 |
| 전체 정지 | 준비·교정 포함300초, PC 확인5초 단절, STOP/처리 가능한 오류 |

화면의 PWM 값은 **명령·레지스터 확인값**이며 모터 각도나 패널 위치를 실제로 측정한 피드백이 아닙니다.

### 에셋·라이브러리 출처

- **SPZ:** 현재 사용하지 않습니다. 실제 공간의 Gaussian Splatting 스캔 장소·파일은 아직 제공되지 않았고, 기존 맵과 큐브는 절차적 테스트 도형입니다.
- **얼굴 GLB:** Lee Perry-Smith / Infinite-Realities, *Infinite, 3D Head Scan*, CC BY3.0. [three.js r180 배포 출처](https://github.com/mrdoob/three.js/tree/r180/examples/models/gltf/LeePerrySmith), [로컬 원본·라이선스](assets/lee-perry-smith/ATTRIBUTION.md).
- 얼굴은 하단 절단·마감·좌표 변환·크기 정규화 후 `head-data.mjs`에 내장했습니다. 사용자 얼굴을 센서로 복원한 모델이 아닙니다. [변환 도구](tools/import_head_model.py).
- **MQTT.js 5.16.0:** MIT. [로컬 라이선스](assets/vendor/MQTT-LICENSE.md), [공식 npm 출처·고정 버전 해시](assets/vendor/MQTT-SOURCE.json). 런타임 CDN 다운로드를 요구하지 않습니다.
- WebGL은 브라우저 기본 API입니다. Node는 빌드용, Playwright 1.57.0은 개발 검사에만 사용합니다. [제3자 출처 정리](THIRD_PARTY_NOTICES.md)

`secrets.py`·인증서·비밀번호·원시 장치 로그는 저장소에 올리지 않습니다. 실물용 EMQX 계정은 채점 완료 안내 전까지 유지하고, 성적 산출이 끝났다는 안내 후 삭제하거나 비밀번호를 변경합니다. 보드 없는 시뮬레이션에는 계정이 필요 없습니다.

## 5. 알려진 한계

- IMU로 상대 회전만 추정하며 눈 XYZ는 미측정입니다. 절대 yaw 기준이 없어 드리프트할 수 있고, 장착 방향·정지 교정 상태에 영향을 받습니다.
- 가상0~30mm를 펄스 폭으로 대응시켰지만 실제 기구의 직선 변위·하중·채널별 끝값은 별도 검증 대상입니다. 구조물 시험 범위600~2150µs를 사용합니다.
- 실제 모터·전원과 최종 웹 왕복 검증은 제작자가 진행 중입니다. 보드/센서 확인과 모의 USB·MQTT 검사를 실기기 전체 검증으로 표시하지 않습니다.
- SPZ 공간 로드·점군 밀도 기반 형상 해석은 이번 제출 기본 버전에서 제외했습니다. 제공 파일과 좌표계가 정해지면 후속 작업으로 연결합니다.

**짝 보완:** 제작자가 받은 피드백과 반영/미반영 사항·이유를 정리 중입니다.<br>
현재 이를 임의로 채우지 않았으며, 정리 후 이 항목을 2~3줄로 갱신할 예정입니다.

## 6. 생성형 AI 사용 내역

OpenAI ChatGPT/Codex를 사용해 웹 UI·WebGL 렌더링, MicroPython 센서/PCA 코드, USB·MQTT 중계, 테스트와 README 초안을 작성·수정했습니다.<br>
요구사항 결정, 실물 조립·배선, 동작 범위 관찰·실기기 검증과 시연 영상 촬영은 제작자가 담당하며, 검증 전 항목은 완료로 적지 않았습니다.<br>
얼굴 모델은 AI 생성물이 아니라 출처를 명시한 공개 스캔이며, 대표 화면은 자체 시뮬레이션의 캡처입니다.

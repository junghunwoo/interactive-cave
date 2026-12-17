# Interactive CAVE · 최종 제출 링크

제출 마감:2026-12-14(월)23:59, e-campus.

| 제출 항목 | 공개 링크 |
|---|---|
| ① GitHub Pages 디지털 트윈 | https://junghunwoo.github.io/interactive-cave/ |
| ① ESP32 발행기 진입점 | https://github.com/junghunwoo/interactive-cave/blob/main/firmware/main.py |
| ② 전체 소스·커밋 이력 | https://github.com/junghunwoo/interactive-cave |
| ③ 실물 시연 영상 — 바로 재생 | https://junghunwoo.github.io/interactive-cave/demo.html |
| ④ 루트 README.md | https://github.com/junghunwoo/interactive-cave/blob/main/README.md |

영상은 제작자 제공 원본이며1분25.6초입니다. [MP4 직접 링크](https://junghunwoo.github.io/interactive-cave/assets/media/interactive-cave-demo.mp4)로도 열 수 있습니다.

ESP32의 실제 센서 발행·PCA 제어 루프는 [firmware/cave_integrated.py](firmware/cave_integrated.py), 페이지의 USB↔EMQX 중계는 [web/browser-bridge.mjs](web/browser-bridge.mjs)입니다.

보드 없는 관람자는 트윈 페이지에서 바로 WASD·이동 버튼·머리 자세 슬라이더를 조절하면 됩니다. 기본 상태는 자동 회전 없는 수동 체험이며 보드·브로커·계정이 필요 없습니다.
실물 체험은 페이지의 **실물 연결**에 MQTT 아이디 `4285-page`, 비밀번호 `4285`를 입력해 MQTT·ESP32 USB를 연결합니다. [실행 순서](docs/reproduce.md#페이지에서-실물-실행)를 따르며 PowerShell 중계는 필요 없습니다.
실물 사진·짝 보완·AI 사용 내역·GLB/SPZ 출처는 루트 README에 포함했습니다. 사색의 광장 SPZ 원본은196MB로100MB 제한을 초과하므로 공개 저장소에서 제외하고 [제작자·스캔 장소·사용 범위](docs/spz-source.md)를 명시했습니다.

이 문서는 제출할 링크 모음이며 e-campus 제출 완료 증빙이 아닙니다.

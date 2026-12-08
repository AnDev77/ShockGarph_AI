# 검증된 Java 이미지의 뉴스 수집·초안 자동화

2026-12-08 KST. 이 저장소의 기존 Alpaca/R2 설정을 사용하고 제품 수집·금융 계산·검색·요약·승인은 Java에 둔다. Python 제품 게이트웨이를 다시 만들지 않았다.

## 변경 구조와 판단

`scripts/capture_java_news.mjs`는 인프라 실행 조율만 한다. SSM describe로 건강한 현재 API digest/소스 revision을 읽고 main에 속한 동일 ECR 이미지를 GitHub runner에서 실행한다. 기존 Alpaca 비밀 변수는 collector에만 전달한다. CAMT/SPCX/AVGO/QQQ/SPY 원본을 비공개 archive로 묶고 R2 쓰기/readback SHA를 확인한 뒤 짧은 서명 URL로 EC2 고정 import/generate 문서에 전달한다. Gemini 키는 기존 EC2 비공개 설정에 남긴다. 기사 본문·키·서명 URL은 공개 artifact로 올리지 않는다.

`configs/news-source-policy.json`은 기존 선택 공급자 Alpaca의 프로젝트 사용 설정이다. 원문 저장/임베딩/LLM 전송을 명시하고 자동 공개는 false다. 법적 계약서를 검토했다는 기록으로 바꾸지 않는다. archive20MB·공유 버킷8GB 예산을 강제하고 미확인 충돌/초과는 중단한다. 오류는 whitelist HTTP 코드만 내보내고 공급자 본문·자격 증명은 숨긴다.

`.github/workflows/java-news-capture.yml`은 PR에서 비밀값 없는 Node 계약만 검증한다. 실제 실행은 main+`NEWS_CAPTURE_ENABLED=true`+`news-capture` 환경+한 번에 한 workflow다. 기존 공시 batch와 서버 lock을 공유하는 고정 worker를 쓴다. 미국 동부 평일21:35 예약이며 거래일은 Java 공식 캘린더가 결정한다. 정확한 실행 시각을 보장하거나 장중5분 증분 수집이라고 부르지 않는다. 자동 승인·배포·임의 shell 권한은 없다.

기존 Python 연구·가격 수집 workflow는 수정하지 않는다. 새 기능은 같은 뉴스 공개 목표의 Java/웹 작업에 의존하며 새로운 독립 제품 기능이 아니다. 새 AWS 역할/SSM 문서/환경 설정은 적용 전 구체적 범위 확인이 필요하다. 현재 예약은 비활성이다.

## 로컬 검증과 오류

Node 단위6개와 actionlint 통과. 공식 GitHub 문법에서 지원하는 schedule timezone을 구버전 actionlint가 인식하지 못하는 항목만 제외했다. Docker Python3.12에서 wheel 빌드·필수14파일 검사, Ruff/Pyright 오류0, `make test` 전체269개 성공(기존 Starlette 경고1). 처음 최소 이미지의 libatomic 누락으로 Pyright 실행이 실패해 도구 라이브러리를 준비하고 전체 검사를 재실행했다. 호스트 PowerShell의 변수 전달로 빈 경로가 bind된 실행도 실패했으며 고정 경로 bash 스크립트로 수정한 실행 로그를 보존했다. 이 실패를 시험 성공으로 세지 않는다.

원격 CI·IAM/SSM 적용·실제 Alpaca/R2/Gemini·예약 반복 실행은 로컬 시험과 구분해 후속 기록한다. 아직 현재 workflow가 실제 초안을 생성하거나 사용자가 뉴스를 읽었다고 주장하지 않는다.

## 새 수집 명세 후속

12/8 명세의 checkpoint/overlap/CAS/영속 index job과 실제 MySQL 경쟁 시험은 Java 후속 계획에 있다. 이번 전체 캡처/불변 전달 자동화가 증분 수집·독립 비동기 색인 완료를 의미하지 않는다. 후속은 기존 실행기 하나를 재사용하고 공급자 설정을 다시 받거나 Kafka/Redis lock을 즉시 추가하지 않는다.

사용자 점검: PR/CI→정확한 AWS 범위 적용→5종목 실제 원본/UUID/시각 확인→Java 검토 초안 원문 대조→정확한 hash 승인→웹 인수→같은 입력 재실행 재사용 순서다. 예상 밖 요금·권한·품질 실패는 공개를 차단한다.

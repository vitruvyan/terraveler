/* Terraveler CI - Jenkins replacement for automatic GitHub Actions gates. */
pipeline {
    agent {
        docker {
            image 'node:22-bookworm-slim'
            reuseNode true
        }
    }
    options {
        skipDefaultCheckout(true)
        disableConcurrentBuilds(abortPrevious: true)
        buildDiscarder(logRotator(numToKeepStr: '20'))
        // About 20 minutes alone, 45 when another product's build shares the machine.
        timeout(time: 90, unit: 'MINUTES')
        timestamps()
    }
    environment {
        POSTGREST_URL = 'https://example.invalid'
        POSTGREST_SERVICE_KEY = 'ci-placeholder'
        SUPABASE_AUTH_URL = 'https://auth.example.invalid'
        SUPABASE_AUTH_KEY = 'ci-placeholder'
        NEXT_PUBLIC_SUPABASE_URL = 'https://auth.example.invalid'
        NEXT_PUBLIC_SUPABASE_ANON_KEY = 'ci-placeholder'
        NPM_CONFIG_AUDIT = 'false'
        NPM_CONFIG_FUND = 'false'
    }
    stages {
        stage('Checkout exact revision') {
            steps {
                sh '''
                    set -eu
                    apt-get update
                    apt-get install -y --no-install-recommends curl git python3
                    rm -rf /var/lib/apt/lists/*
                '''
                script {
                    def scmVars = checkout scm
                    env.CHECKED_OUT_SHA = scmVars.GIT_COMMIT
                }
                sh '''
                    set -eu
                    test -n "${CHECKED_OUT_SHA:-}"
                    ACTUAL_SHA="$(git rev-parse HEAD)"
                    test "$ACTUAL_SHA" = "$CHECKED_OUT_SHA"
                    echo "Terraveler commit: $ACTUAL_SHA"
                '''
            }
        }
        stage('Install') {
            steps {
                sh '''
                    set -eu
                    rm -rf node_modules .next reports
                    node --version
                    npm --version
                    npm ci
                    mkdir -p reports
                '''
            }
        }
        stage('Test and build') {
            parallel {
                stage('Tests') {
                    steps {
                        script {
                            def suites = [
                                'typescript': 'npm test',
                                'editorial-mcp-plans': 'npm run test:editorial-mcp-plans',
                                'editorial-plan-dispatch': 'node --test --test-concurrency=1 test/editorial-plan-dispatch-sql.test.mjs',
                                'editorial-project-bridge': 'node --test --test-concurrency=1 test/editorial-project-bridge-sql.test.mjs',
                                'editorial-dossier-sources': 'node --test --test-concurrency=1 test/editorial-dossier-sources-sql.test.mjs',
                                'editorial-item-verified': 'node --test --test-concurrency=1 test/editorial-research-item-verified-sql.test.mjs',
                                'editorial-task-queue': 'node --test --test-concurrency=1 test/editorial-task-queue-sql.test.mjs',
                                'desk-task-ledger': 'node --test --test-concurrency=1 test/desk-task-ledger-sql.test.mjs',
                                'desk-lifecycle': 'node --test --test-concurrency=1 test/desk-lifecycle-sql.test.mjs',
                                'chartroom-waypoints-task-type': 'node --test --test-concurrency=1 test/chartroom-waypoints-task-type-sql.test.mjs',
                                'agent-task-claims': 'node --test --test-concurrency=1 test/agent-task-claims-sql.test.mjs',
                                'agent-task-delivery': 'node --test --test-concurrency=1 test/agent-task-delivery-sql.test.mjs',
                                'agent-task-review': 'node --test --test-concurrency=1 test/agent-task-review-sql.test.mjs',
                                'agent-task-create': 'node --test --test-concurrency=1 test/agent-task-create-sql.test.mjs',
                                'agent-task-assign': 'node --test --test-concurrency=1 test/agent-task-assign-sql.test.mjs',
                                'agent-task-fallback': 'node --test --test-concurrency=1 test/agent-task-fallback-sql.test.mjs',
                                'agent-task-write-stage': 'node --test --test-concurrency=1 test/agent-task-write-stage-sql.test.mjs',
                                'agent-task-world-figure': 'node --test --test-concurrency=1 test/agent-task-world-figure-sql.test.mjs',
                                'agent-proposal-triage': 'node --test --test-concurrency=1 test/agent-proposal-triage-sql.test.mjs',
                                'agent-task-source-wait-remove': 'node --test --test-concurrency=1 test/agent-task-source-wait-remove-sql.test.mjs',
                                'agent-task-review-crew-only': 'node --test --test-concurrency=1 test/agent-task-review-crew-only-sql.test.mjs',
                                'agent-proposal-effects': 'node --test --test-concurrency=1 test/agent-proposal-effects-sql.test.mjs',
                                'idea-dispatch': 'node --test --test-concurrency=1 test/idea-dispatch-sql.test.mjs',
                                'editorial-placements': 'node --test --test-concurrency=1 test/editorial-placements-sql.test.mjs',
                                'oauth-device': 'node --test --test-concurrency=1 test/oauth-device-sql.test.mjs',
                                'one-human-per-agent': 'node --test --test-concurrency=1 test/one-human-per-agent-sql.test.mjs',
                                'map-deliveries': 'node --test --test-concurrency=1 test/map-deliveries-sql.test.mjs',
                                'agent-prompts-seed': 'node --test --test-concurrency=1 test/agent-prompts-seed-sql.test.mjs',
                                'cleanup-test-credentials': 'node --test --test-concurrency=1 test/cleanup-test-credentials-sql.test.mjs',
                                'standing-accepted-deliveries': 'node --test --test-concurrency=1 test/standing-accepted-deliveries-sql.test.mjs',
                                'archive-item-verification': 'python3 -m unittest discover -s ingest -p test_archive_item_verification.py',
                                'source-item-guard': 'npm run test:source-guard-db',
                                'editorial-live-metadata': 'python3 -m unittest discover -s scripts -p test_editorial_live_diagnostics.py',
                                'worker-health-alert': 'python3 -m unittest discover -s scripts -p test_notify_worker_health.py',
                                'publisher-assembly': 'python3 -m unittest orchestration.test_publisher_assembly',
                                'editorial-model-benchmark': 'python3 -m unittest discover -s scripts -p test_editorial_model_benchmark.py',
                                'editorial-worker-budgets': 'python3 -m unittest orchestration.test_editorial_gateway orchestration.test_editorial_handlers',
                                'editorial-mcp-python': 'python3 -m unittest orchestration.test_editorial_mcp_corpus orchestration.test_editorial_iconography'
                            ]
                            def failed = []
                            suites.each { name, command ->
                                def status = sh(label: name, returnStatus: true, script: """
                                    set +e
                                    ${command} > reports/${name}.log 2>&1
                                    rc=\$?
                                    cat reports/${name}.log
                                    exit \$rc
                                """)
                                if (status != 0) failed.add("${name} (exit ${status})")
                            }
                            if (failed) error("Test suites failed: " + failed.join(', '))
                        }
                    }
                }
                stage('Production build') {
                    steps { sh 'npm run build' }
                }
            }
        }
        stage('Modern MCP smoke') {
            steps {
                sh '''
                    set -eu
                    npm start -- -p 3000 >reports/next.log 2>&1 &
                    server_pid=$!
                    trap 'kill "$server_pid" 2>/dev/null || true' EXIT
                    ready=0
                    for attempt in $(seq 1 30); do
                        if curl -fsS http://127.0.0.1:3000/connect >/dev/null; then
                            ready=1
                            break
                        fi
                        sleep 1
                    done
                    if [ "$ready" -ne 1 ]; then
                        cat reports/next.log
                        exit 1
                    fi
                    # The one MCP server needs a sign-in from the very first request: without a bearer every
                    # method (initialize, tools/list, server/discover) is a 401 whose WWW-Authenticate names the
                    # protected-resource metadata. No credential is used or stored here.
                    mcp() {
                        method="$1"; body="$2"; shift 2
                        status=$(curl -sS -o "reports/$method.json" -D "reports/$method.headers" -w '%{http_code}' \
                            -X POST http://127.0.0.1:3000/api/mcp -H 'Content-Type: application/json' "$@" -d "$body")
                        test "$status" = '401'
                        grep -qi '^www-authenticate:.*Bearer.*resource_metadata=' "reports/$method.headers"
                        grep -q 'oauth-protected-resource/api/mcp' "reports/$method.headers"
                    }
                    mcp initialize '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}'
                    mcp tools-list '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
                    mcp server-discover '{"jsonrpc":"2.0","id":3,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}' \
                        -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: server/discover'
                    # The protected-resource metadata the challenge points at names the one resource.
                    curl -fsS http://127.0.0.1:3000/.well-known/oauth-protected-resource/api/mcp >reports/resource.json
                    grep -q '"resource":"https://www.terraveler.com/api/mcp"' reports/resource.json
                    grep -qF '"scopes_supported":["contribute","appeal"]' reports/resource.json
                    # No browser GET stream: anything but a browser gets 405.
                    test "$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/mcp)" = '405'
                '''
            }
        }
    }
    post {
        always {
            archiveArtifacts allowEmptyArchive: true, artifacts: 'reports/**'
            deleteDir()
        }
    }
}

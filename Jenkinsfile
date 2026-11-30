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
        timeout(time: 30, unit: 'MINUTES')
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
                                'agent-task-claims': 'node --test --test-concurrency=1 test/agent-task-claims-sql.test.mjs',
                                'agent-task-delivery': 'node --test --test-concurrency=1 test/agent-task-delivery-sql.test.mjs',
                                'agent-task-review': 'node --test --test-concurrency=1 test/agent-task-review-sql.test.mjs',
                                'agent-task-create': 'node --test --test-concurrency=1 test/agent-task-create-sql.test.mjs',
                                'agent-task-assign': 'node --test --test-concurrency=1 test/agent-task-assign-sql.test.mjs',
                                'agent-task-fallback': 'node --test --test-concurrency=1 test/agent-task-fallback-sql.test.mjs',
                                'agent-proposal-triage': 'node --test --test-concurrency=1 test/agent-proposal-triage-sql.test.mjs',
                                'agent-task-source-wait': 'node --test --test-concurrency=1 test/agent-task-source-wait-sql.test.mjs',
                                'standing-accepted-deliveries': 'node --test --test-concurrency=1 test/standing-accepted-deliveries-sql.test.mjs',
                                'archive-item-verification': 'python3 -m unittest discover -s ingest -p test_archive_item_verification.py',
                                'source-item-guard': 'npm run test:source-guard-db',
                                'editorial-live-metadata': 'python3 -m unittest discover -s scripts -p test_editorial_live_diagnostics.py',
                                'editorial-model-benchmark': 'python3 -m unittest discover -s scripts -p test_editorial_model_benchmark.py',
                                'editorial-worker-budgets': 'python3 -m unittest orchestration.test_editorial_gateway orchestration.test_editorial_handlers',
                                'editorial-mcp-python': 'python3 -m unittest orchestration.test_editorial_mcp_corpus'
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
                    curl -fsS -X POST http://127.0.0.1:3000/api/mcp                       -H 'Content-Type: application/json'                       -H 'MCP-Protocol-Version: 2026-07-28'                       -H 'Mcp-Method: server/discover'                       -d '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'                       >reports/discover.json
                    grep -q '2026-07-28' reports/discover.json
                    grep -q 'io.modelcontextprotocol/serverInfo' reports/discover.json
                    curl -fsS -X POST http://127.0.0.1:3000/api/mcp                       -H 'Content-Type: application/json'                       -H 'MCP-Protocol-Version: 2026-07-28'                       -H 'Mcp-Method: tools/list'                       -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'                       >reports/tools.json
                    grep -q 'get_capabilities' reports/tools.json
                    ! grep -q '"name":"register"' reports/tools.json
                    curl -fsS -X POST http://127.0.0.1:3000/api/mcp                       -H 'Content-Type: application/json'                       -H 'MCP-Protocol-Version: 2026-07-28'                       -H 'Mcp-Method: tools/call'                       -H 'Mcp-Name: get_capabilities'                       -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_capabilities","arguments":{},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'                       >reports/capabilities.json
                    grep -q 'anonymous' reports/capabilities.json
                    grep -q 'publish' reports/capabilities.json
                    status=$(curl -sS -o reports/challenge.json -D reports/challenge.headers -w '%{http_code}'                       -X POST http://127.0.0.1:3000/api/mcp                       -H 'Content-Type: application/json'                       -H 'MCP-Protocol-Version: 2026-07-28'                       -H 'Mcp-Method: tools/call'                       -H 'Mcp-Name: claim_gap'                       -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"claim_gap","arguments":{"gap_id":1},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}')
                    test "$status" = '401'
                    grep -qi '^www-authenticate:.*Bearer' reports/challenge.headers
                    grep -q 'mcp/www_authenticate' reports/challenge.json
                    mismatch=$(curl -sS -o reports/mismatch.json -w '%{http_code}'                       -X POST http://127.0.0.1:3000/api/mcp                       -H 'Content-Type: application/json'                       -H 'MCP-Protocol-Version: 2026-07-28'                       -H 'Mcp-Method: tools/list'                       -H 'Mcp-Name: wrong-name'                       -d '{"jsonrpc":"2.0","id":5,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}')
                    test "$mismatch" = '400'
                    grep -q -- '-32020' reports/mismatch.json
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

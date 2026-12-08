import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest
from testcontainers.community.postgres import PostgresContainer
from testcontainers.community.redis import RedisContainer
from testcontainers.core.container import DockerContainer
from testcontainers.core.wait_strategies import LogMessageWaitStrategy

BACKEND_DIR = Path(__file__).resolve().parents[2]


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    if os.environ.get("DOCUMIND_TEST_DOCKER") == "1":
        return
    skipped = pytest.mark.skip(
        reason="Set DOCUMIND_TEST_DOCKER=1 to run disposable Docker tests"
    )
    for item in items:
        if item.get_closest_marker("docker"):
            item.add_marker(skipped)


@pytest.fixture(scope="session")
def postgres_url() -> Iterator[str]:
    with PostgresContainer("pgvector/pgvector:pg17", driver="asyncpg") as postgres:
        url = postgres.get_connection_url()
        env = {**os.environ, "DATABASE_URL": url}
        # A fresh database catches migration and model drift alongside the integration checks.
        for command in (("upgrade", "head"), ("check",)):
            subprocess.run(
                [sys.executable, "-m", "alembic", *command],
                env=env,
                cwd=BACKEND_DIR,
                check=True,
                timeout=60,
            )
        yield url


@pytest.fixture(scope="session")
def redis_url() -> Iterator[str]:
    with RedisContainer("redis:7-alpine") as redis:
        yield f"redis://{redis.get_container_host_ip()}:{redis.get_exposed_port(6379)}/0"


@pytest.fixture(scope="session")
def kafka_url() -> Iterator[str]:
    # The advertised host port is assigned by Docker. Start Kafka after it is known.
    command = [
        "sh",
        "-ec",
        "while [ ! -s /tmp/documind-kafka-address ]; do sleep 0.1; done; "
        'export KAFKA_ADVERTISED_LISTENERS="PLAINTEXT://$(cat /tmp/documind-kafka-address)"; '
        "exec /etc/kafka/docker/run",
    ]
    container = (
        DockerContainer("apache/kafka:3.9.0")
        .with_exposed_ports(9092)
        .with_command(command)
    )
    for key, value in {
        "KAFKA_NODE_ID": "1",
        "KAFKA_PROCESS_ROLES": "broker,controller",
        "KAFKA_CONTROLLER_QUORUM_VOTERS": "1@localhost:9093",
        "KAFKA_LISTENERS": "PLAINTEXT://:9092,CONTROLLER://:9093",
        "KAFKA_CONTROLLER_LISTENER_NAMES": "CONTROLLER",
        "KAFKA_INTER_BROKER_LISTENER_NAME": "PLAINTEXT",
        "KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR": "1",
        "KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS": "0",
        "KAFKA_HEAP_OPTS": "-Xms256m -Xmx256m",
    }.items():
        container.with_env(key, value)
    with container as kafka:
        bootstrap = f"{kafka.get_container_host_ip()}:{kafka.get_exposed_port(9092)}"
        result = kafka.exec(
            [
                "sh",
                "-ec",
                'printf "%s" "$1" > /tmp/documind-kafka-address',
                "sh",
                bootstrap,
            ]
        )
        assert result.exit_code == 0, result.output
        LogMessageWaitStrategy("Kafka Server started").with_startup_timeout(
            60
        ).wait_until_ready(kafka)
        yield bootstrap

"""Who can reach the plans."""

import uuid

import pytest
from pydantic import ValidationError

from app.api.deps import get_db
from app.core.config import DEVELOPMENT_KEY, Settings

PLAN = f"/api/plans/{uuid.uuid4()}"
HEADERS = {"x-internal-key": DEVELOPMENT_KEY, "x-user-id": str(uuid.uuid4())}


@pytest.fixture
def api(app, client, mock_db):
    app.dependency_overrides[get_db] = lambda: mock_db
    yield client
    app.dependency_overrides.clear()


@pytest.mark.parametrize(
    "path",
    ["/api/plans", PLAN, f"{PLAN}/image", PLAN.replace("plans", "drawings") + "/cad"],
)
@pytest.mark.parametrize(
    "headers",
    [{}, {"x-user-id": HEADERS["x-user-id"]}, {**HEADERS, "x-internal-key": "guess"}],
)
def test_only_the_backend_can_call(api, path, headers):
    assert api.get(path, headers=headers).status_code == 401


def test_the_request_must_say_its_user(api):
    assert api.get("/api/plans", headers={**HEADERS, "x-user-id": ""}).status_code == 401


def test_a_plan_of_someone_else_is_not_found(api, mock_db):
    mock_db.scalar.return_value = None

    assert api.get(PLAN, headers=HEADERS).status_code == 404
    # The query itself carries the owner, and nothing else ran
    query = str(mock_db.scalar.call_args.args[0])
    assert "plans.owner_id" in query
    mock_db.execute.assert_not_called()


def test_health_stays_open(client):
    assert client.get("/health").status_code != 401


def test_production_needs_its_own_key():
    with pytest.raises(ValidationError, match="PLAN_SERVICE_KEY"):
        Settings(app_env="production", plan_service_key=DEVELOPMENT_KEY)
    assert Settings(app_env="production", plan_service_key="own").plan_service_key == "own"

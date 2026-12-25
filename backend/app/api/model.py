from fastapi import APIRouter, HTTPException, status

from app.api.deps import CurrentUser
from app.ml.predictor import ModelNotAvailable, get_predictor

router = APIRouter(prefix="/model", tags=["model"])


@router.get("")
def model_card(_: CurrentUser) -> dict:
    """The deployed model's card: version, data, metrics, feature importance."""
    try:
        return get_predictor().card
    except ModelNotAvailable as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(e)) from e

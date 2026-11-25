"""Knowledge page: Argus team documents."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from .. import knowledge
from ..models import User
from ..security import get_current_user

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


@router.get("")
def list_knowledge(_user: User = Depends(get_current_user)) -> dict:
    docs = knowledge.list_docs()
    return {
        "docs": docs,
        "source": "argus-service-team/docs",
        "gitlab": "http://172.31.33.133:5000/kteam/argus-team-docs/-/tree/0289d4df8b297ec2399db4e680a5fc76d456c258/",
        "note": "GitLab asked for a sign-in. These are the Argus team documents for the live controller.",
    }


@router.get("/{doc_id}")
def read_knowledge(doc_id: str, _user: User = Depends(get_current_user)) -> dict:
    doc = knowledge.read_doc(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return doc

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime, timezone

from sqlalchemy import Boolean, Date, Enum, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from .db import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Role(str, enum.Enum):
    """Access hierarchy: Admin > Manager > User > Viewer.

    Never compare roles by identity to decide what someone may do -- compare
    ranks. `ROLE_RANK` below is the only place the ordering is written down.
    """

    ADMIN = "admin"
    MANAGER = "manager"   # runs the shop day to day: edits orders, administers people
    USER = "user"         # signed-in staff; may change status/stage on unlocked orders
    VIEWER = "viewer"


class POStatus(str, enum.Enum):
    NEED_MATERIAL_SIZE = "need_material_size"
    ORDER_MATERIAL = "order_material"
    MATERIAL_INCOMING = "material_incoming"
    WAITING_SETUP = "waiting_setup"
    RUNNING = "running"
    DEBURR = "deburr"
    INSPECTION = "inspection"
    READY_TO_PLATE = "ready_to_plate"
    READY_TO_SHIP = "ready_to_ship"


class Stage(str, enum.Enum):
    """Kanban column. Derived from status so the calendar and the board never disagree."""

    PENDING = "pending"
    ON_HOLD = "on_hold"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"


class Priority(str, enum.Enum):
    HOT = "hot"
    HIGH = "high"
    NORMAL = "normal"
    LOW = "low"


class Inspection(str, enum.Enum):
    FORMAL = "formal"
    STANDARD = "standard"
    SOURCE = "source"
    NONE = "none"


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(160))
    org: Mapped[str | None] = mapped_column(String(120), nullable=True)
    role: Mapped[Role] = mapped_column(Enum(Role, native_enum=False), default=Role.VIEWER)
    avatar_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    # Layout the person set for themselves (provision column widths, and similar).
    ui_prefs: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # Closet points, item counts, and what Mona is wearing. See app/loot.py.
    loot: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_pending: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    last_login_at: Mapped[datetime | None] = mapped_column(nullable=True)

    purchase_orders: Mapped[list[PurchaseOrder]] = relationship(back_populates="owner")
    activity: Mapped[list[Activity]] = relationship(
        back_populates="actor", cascade="all, delete-orphan"
    )
    # Notes stay when the author leaves: SET NULL on actor_id, no delete-orphan.
    comments: Mapped[list["POComment"]] = relationship(back_populates="actor")

    @property
    def initials(self) -> str:
        parts = [p for p in self.name.replace("(", " ").split() if p[:1].isalpha()]
        return "".join(p[0] for p in parts[:2]).upper() or self.email[:2].upper()


class PurchaseOrder(Base):
    """One job card: a PO line with its material + finishing detail, due on a date."""

    __tablename__ = "purchase_orders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)

    # header
    job_no: Mapped[str] = mapped_column(String(32), index=True)          # J-42
    po_number: Mapped[str] = mapped_column(String(64), index=True)       # J03CE6AA
    part_number: Mapped[str] = mapped_column(String(64))                 # 0A44DD1
    qty: Mapped[int] = mapped_column(Integer, default=1)
    due_date: Mapped[date] = mapped_column(Date, index=True)

    # material + geometry
    dims: Mapped[str | None] = mapped_column(String(120), nullable=True)      # 0.905 x 0.870 x 0.345in
    mat_dim: Mapped[str | None] = mapped_column(String(120), nullable=True)   # 1.25 x 1.7 x .500
    material: Mapped[str | None] = mapped_column(String(160), nullable=True)  # AL 6061-T651, Plate
    finish: Mapped[str | None] = mapped_column(String(200), nullable=True)    # CLEAR ANODIZE; CHEM FILM GOLD
    certificates: Mapped[str | None] = mapped_column(String(500), nullable=True)

    # process — inspection / priority are plain strings so Admin can extend the
    # published selectionLists without an enum migration (same pattern as status).
    inspection: Mapped[str] = mapped_column(String(40), default=Inspection.STANDARD.value)
    hardware: Mapped[bool] = mapped_column(Boolean, default=False)
    # Stored as a plain string so Admin-defined statuses can land without an
    # enum migration. Seeded / day-one values match POStatus members. Values
    # are the lowercase keys (`need_material_size`), not member names — see migrations.REPAIRS.
    status: Mapped[str] = mapped_column(String(40), default=POStatus.NEED_MATERIAL_SIZE.value, index=True)
    priority: Mapped[str] = mapped_column(String(40), default=Priority.NORMAL.value, index=True)
    # while set, only an admin may change the row -- including clearing it
    locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # context
    customer: Mapped[str | None] = mapped_column(String(120), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)  # "no dim change, just censoring"
    thumbnail_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)

    # Admin-defined attributes. Removing a custom field from board settings
    # hides it from the UI; values already written here are left alone.
    custom_fields: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    # Editable traveler packet overrides (work order / program / Word fields).
    # Merged over live PO values when generating PDF/DOCX/XLSX. Does not move
    # Modified — traveler generate activity is excluded from that derivation.
    traveler_draft: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # Support multiple parts/components per PO. Each part is a small dict with
    # keys like part_number, part_name, qty, thumbnail_url. Kept as JSON to avoid
    # an extra table migration for a first pass.
    parts: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # Which part the board cards show. Everyone sees this index; 0 is the first.
    display_part_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Job header bar color for the whole order; body/middle color for a
    # single-part card (multi-part faces store their own on each parts[] dict).
    header_color: Mapped[str | None] = mapped_column(String(7), nullable=True)
    body_color: Mapped[str | None] = mapped_column(String(7), nullable=True)
    # Extra gray status line, per part (PO-level is the single-part fallback).
    secondary_status: Mapped[str | None] = mapped_column(String(80), nullable=True)

    # 3D model slot: one per order, sitting beside the photo. The URL points at the
    # file exactly as uploaded -- no server-side conversion; the browser translates
    # CAD formats itself. Name and size ride along so the card can label the slot
    # without fetching the model.
    model_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    model_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    model_size: Mapped[int | None] = mapped_column(Integer, nullable=True)

    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    owner: Mapped[User | None] = relationship(back_populates="purchase_orders")

    comments: Mapped[list[POComment]] = relationship(
        back_populates="purchase_order", cascade="all, delete-orphan"
    )

    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    @property
    def status_label(self) -> str:
        # Prefer the overlay set by board_service.apply_po_overlays; fall back
        # to the hard-coded catalog so a row is still readable before enrich.
        overlay = getattr(self, "_status_label", None)
        if overlay:
            return overlay
        try:
            return STATUS_META[POStatus(self.status)]["label"]
        except (KeyError, ValueError):
            return self.status.replace("_", " ").upper()

    @property
    def stage(self) -> str:
        """Kanban column key. Overlay from board settings when enriched."""
        overlay = getattr(self, "_stage", None)
        if overlay:
            return overlay
        try:
            return STAGE_BY_STATUS[POStatus(self.status)].value
        except (KeyError, ValueError):
            return Stage.PENDING.value

    @property
    def priority_label(self) -> str:
        overlay = getattr(self, "_priority_label", None)
        if overlay:
            return overlay
        key = self.priority if isinstance(self.priority, str) else getattr(self.priority, "value", str(self.priority))
        try:
            return PRIORITY_META[Priority(str(key).casefold())]["label"]
        except (KeyError, ValueError):
            return str(key).replace("_", " ").upper()


class BoardSettings(Base):
    """Singleton published board configuration (card fields, statuses, kanban, …).

    One row (`id=1`). The JSON document is versioned; Admin PUTs replace it
    atomically after validation. Everyone reads the same published config.
    """

    __tablename__ = "board_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    document: Mapped[dict] = mapped_column(JSON, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)
    updated_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class POComment(Base):
    """A note on a purchase order. Not an edit: does not touch lock, trail, or Modified.

    `actor_id` is SET NULL on user delete so the thread keeps its chronology with a
    blank author rather than vanishing (CASCADE) or blocking the delete (RESTRICT).
    Deleting the order cascades the notes away with it.
    """

    __tablename__ = "po_comments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    purchase_order_id: Mapped[str] = mapped_column(
        ForeignKey("purchase_orders.id", ondelete="CASCADE"), index=True
    )
    purchase_order: Mapped[PurchaseOrder] = relationship(back_populates="comments")
    # Prefer SET NULL over CASCADE: wiping notes when someone leaves erases shop
    # context; prefer a nameless bubble over a hole in the thread.
    actor_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    actor: Mapped[User | None] = relationship(back_populates="comments")
    body: Mapped[str] = mapped_column(Text)
    # NULL = project chat for the whole PO; 0-based index = that part's thread.
    part_index: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(default=_now, index=True)


class Activity(Base):
    __tablename__ = "activity"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    actor_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    actor: Mapped[User | None] = relationship(back_populates="activity")
    action: Mapped[str] = mapped_column(String(120))                 # "status changed"
    entity_type: Mapped[str] = mapped_column(String(40))             # "purchase_order" | "user"
    entity_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)  # "wait_vqc -> shipped"
    created_at: Mapped[datetime] = mapped_column(default=_now, index=True)


class ClusterSettings(Base):
    """Singleton campus identity (display name on Cluster / floor HUD)."""

    __tablename__ = "cluster_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), default="Firmus")
    xai_api_key: Mapped[str | None] = mapped_column(String(400), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)


class AgentDoc(Base):
    """SOP / reference doc the operator cat can read in chat."""

    __tablename__ = "agent_docs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(200))
    filename: Mapped[str] = mapped_column(String(255))
    text: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(default=_now)


class AgentAttachment(Base):
    """A file dropped on Mona in chat. Images go to Grok vision; text is extracted."""

    __tablename__ = "agent_attachments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    mime: Mapped[str] = mapped_column(String(120), default="application/octet-stream")
    kind: Mapped[str] = mapped_column(String(20), default="file")  # image | text | binary
    text: Mapped[str] = mapped_column(Text, default="")
    url: Mapped[str] = mapped_column(String(400), default="")
    created_at: Mapped[datetime] = mapped_column(default=_now)


class DataHall(Base):
    """A floor plate you drop racks onto. One cluster can have many halls."""

    __tablename__ = "data_halls"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str | None] = mapped_column(String(400), nullable=True)
    width_tiles: Mapped[int] = mapped_column(Integer, default=16)
    depth_tiles: Mapped[int] = mapped_column(Integer, default=12)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    racks: Mapped[list["Rack"]] = relationship(
        back_populates="hall", cascade="all, delete-orphan"
    )


class Rack(Base):
    """A cabinet on a hall grid. (x, y) are integer tile coordinates."""

    __tablename__ = "racks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    hall_id: Mapped[str] = mapped_column(ForeignKey("data_halls.id"), index=True)
    name: Mapped[str] = mapped_column(String(160), index=True)
    x: Mapped[int] = mapped_column(Integer, default=0)
    y: Mapped[int] = mapped_column(Integer, default=0)
    rotation: Mapped[int] = mapped_column(Integer, default=0)  # 0/90/180/270
    height_u: Mapped[int] = mapped_column(Integer, default=42)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Demo power / run state. Usage percentages are derived from these, not stored.
    power_state: Mapped[str] = mapped_column(String(16), default="on")  # on | off
    run_status: Mapped[str] = mapped_column(String(16), default="ready")  # idle | running | ready
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    hall: Mapped[DataHall] = relationship(back_populates="racks")
    devices: Mapped[list["Device"]] = relationship(
        back_populates="rack", cascade="all, delete-orphan"
    )


class Workload(Base):
    """A cluster job / MLPerf run / inference service for the testing board."""

    __tablename__ = "workloads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(160), index=True)
    kind: Mapped[str] = mapped_column(String(40), default="mlperf")  # mlperf|inference|training|workspace
    status: Mapped[str] = mapped_column(String(40), default="pending")  # pending|running|completed|failed|stopped
    project: Mapped[str] = mapped_column(String(80), default="firmus")
    department: Mapped[str] = mapped_column(String(80), default="default")
    node_pool: Mapped[str | None] = mapped_column(String(80), nullable=True)
    pods_running: Mapped[int] = mapped_column(Integer, default=0)
    pods_requested: Mapped[int] = mapped_column(Integer, default=1)
    gpu_request: Mapped[int] = mapped_column(Integer, default=0)
    gpu_allocation: Mapped[int] = mapped_column(Integer, default=0)
    gpu_mem_gb_request: Mapped[int] = mapped_column(Integer, default=0)
    gpu_mem_gb_alloc: Mapped[int] = mapped_column(Integer, default=0)
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    script_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    started_at: Mapped[datetime | None] = mapped_column(nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(nullable=True)


class InventoryNode(Base):
    """SPM / PXE inventory for a compute rack or fabric switch."""

    __tablename__ = "inventory_nodes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    kind: Mapped[str] = mapped_column(String(24), default="compute")  # compute | leaf | spine
    serial: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(160), index=True)
    hall_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    rack_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    bmc_mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    os_mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    pxe_mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    switch_mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    bmc_user: Mapped[str | None] = mapped_column(String(80), nullable=True)
    bmc_password: Mapped[str | None] = mapped_column(String(80), nullable=True)
    bmc_ip: Mapped[str | None] = mapped_column(String(48), nullable=True)
    source: Mapped[str] = mapped_column(String(24), default="demo")
    os_ip: Mapped[str | None] = mapped_column(String(48), nullable=True)
    os_username: Mapped[str | None] = mapped_column(String(80), nullable=True)
    os_password: Mapped[str | None] = mapped_column(String(160), nullable=True)
    pxe_server: Mapped[str | None] = mapped_column(String(120), nullable=True)
    provision_status: Mapped[str] = mapped_column(String(24), default="registered")
    sol_log: Mapped[str | None] = mapped_column(Text, nullable=True)
    provision_started_at: Mapped[datetime | None] = mapped_column(nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)


class PxeServer(Base):
    """A lab PXE host. Argus sync reads http://host:8000 and tags that host's racks."""

    __tablename__ = "pxe_servers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(120))
    host: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    username: Mapped[str] = mapped_column(String(80), default="root")
    password: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)


class Device(Base):
    """One occupant of a rack: compute, switch, PDU, or an empty reservation."""

    __tablename__ = "devices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    rack_id: Mapped[str] = mapped_column(ForeignKey("racks.id"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    kind: Mapped[str] = mapped_column(String(40), default="compute")  # compute|switch|power|empty
    status: Mapped[str] = mapped_column(String(40), default="healthy")  # healthy|warning|critical|offline|empty
    u_start: Mapped[int] = mapped_column(Integer, default=1)  # bottom-most U, 1 at floor
    u_height: Mapped[int] = mapped_column(Integer, default=1)
    last_check_at: Mapped[datetime | None] = mapped_column(nullable=True)
    check_value: Mapped[str | None] = mapped_column(String(120), nullable=True)

    rack: Mapped[Rack] = relationship(back_populates="devices")


class MaxLpsRack(Base):
    """Hardware identity for a MaxLPS GB300 rack (serials, BMC, power shelves)."""

    __tablename__ = "maxlps_racks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    label: Mapped[str] = mapped_column(String(80), index=True)
    serial: Mapped[str | None] = mapped_column(String(80), nullable=True, unique=True, index=True)
    hall: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    model: Mapped[str] = mapped_column(String(80), default="GB300-NVL72")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    origin: Mapped[str] = mapped_column(String(16), default="manual")  # manual | argus
    pxe_server: Mapped[str | None] = mapped_column(String(120), nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    power_state: Mapped[str] = mapped_column(String(16), default="on")
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    nodes: Mapped[list["MaxLpsNode"]] = relationship(
        back_populates="rack", cascade="all, delete-orphan", order_by="MaxLpsNode.index"
    )
    shelves: Mapped[list["MaxLpsShelf"]] = relationship(
        back_populates="rack", cascade="all, delete-orphan", order_by="MaxLpsShelf.index"
    )
    gpus: Mapped[list["MaxLpsGpu"]] = relationship(
        back_populates="rack", cascade="all, delete-orphan"
    )


class MaxLpsNode(Base):
    """Compute node in a MaxLPS rack — BMC / Redfish endpoint."""

    __tablename__ = "maxlps_nodes"
    __table_args__ = (UniqueConstraint("rack_id", "index", name="uq_maxlps_node_slot"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rack_id: Mapped[str] = mapped_column(ForeignKey("maxlps_racks.id", ondelete="CASCADE"), index=True)
    index: Mapped[int] = mapped_column(Integer)
    serial: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    hostname: Mapped[str | None] = mapped_column(String(160), nullable=True)
    bmc_mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    bmc_ip: Mapped[str | None] = mapped_column(String(48), nullable=True)
    bmc_user: Mapped[str | None] = mapped_column(String(80), nullable=True, default="ADMIN")
    bmc_password: Mapped[str | None] = mapped_column(String(160), nullable=True)
    os_mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    os_ip: Mapped[str | None] = mapped_column(String(48), nullable=True)
    os_username: Mapped[str | None] = mapped_column(String(80), nullable=True)
    os_password: Mapped[str | None] = mapped_column(String(160), nullable=True)
    loop_on: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    rack: Mapped[MaxLpsRack] = relationship(back_populates="nodes")
    gpus: Mapped[list["MaxLpsGpu"]] = relationship(back_populates="node")


class MaxLpsGpu(Base):
    """GPU slot identity (NVML / PCI) under a node."""

    __tablename__ = "maxlps_gpus"
    __table_args__ = (UniqueConstraint("rack_id", "node_index", "gpu_index", name="uq_maxlps_gpu_slot"),)

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    rack_id: Mapped[str] = mapped_column(ForeignKey("maxlps_racks.id", ondelete="CASCADE"), index=True)
    node_id: Mapped[str] = mapped_column(ForeignKey("maxlps_nodes.id", ondelete="CASCADE"), index=True)
    node_index: Mapped[int] = mapped_column(Integer)
    gpu_index: Mapped[int] = mapped_column(Integer)
    serial: Mapped[str | None] = mapped_column(String(80), nullable=True)
    uuid: Mapped[str | None] = mapped_column(String(80), nullable=True)
    pci_addr: Mapped[str | None] = mapped_column(String(32), nullable=True)
    model: Mapped[str] = mapped_column(String(80), default="GB300")
    tdp_w: Mapped[float] = mapped_column(Float, default=1400.0)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    rack: Mapped[MaxLpsRack] = relationship(back_populates="gpus")
    node: Mapped[MaxLpsNode] = relationship(back_populates="gpus")


class MaxLpsShelf(Base):
    """Power shelf / PDU feeding the rack busbar."""

    __tablename__ = "maxlps_shelves"
    __table_args__ = (UniqueConstraint("rack_id", "index", name="uq_maxlps_shelf_slot"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rack_id: Mapped[str] = mapped_column(ForeignKey("maxlps_racks.id", ondelete="CASCADE"), index=True)
    index: Mapped[int] = mapped_column(Integer)
    serial: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(48), nullable=True)
    mac: Mapped[str | None] = mapped_column(String(24), nullable=True)
    user: Mapped[str | None] = mapped_column(String(80), nullable=True)
    password: Mapped[str | None] = mapped_column(String(160), nullable=True)
    model: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    rack: Mapped[MaxLpsRack] = relationship(back_populates="shelves")


class ClusterHealthSample(Base):
    """Hottest temperature, summed PSU watts, and sensor status for the history graphs."""

    __tablename__ = "cluster_health_samples"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ts: Mapped[datetime] = mapped_column(index=True, default=_now)
    temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    psu_w: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Per-node [bmc_ip, node_index, rack_id, hottest_c, psu_watts]. Null on the fast cluster rows.
    nodes: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # Rollup status for leak, temperature, system, power shelf, PSU, and fans.
    status: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class GpuWattSample(Base):
    """One GPU's watts, about every 30 seconds, kept for 8 days."""

    __tablename__ = "gpu_watt_samples"
    __table_args__ = (Index("ix_gpu_watt_samples_gpu_ts", "gpu_id", "ts"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ts: Mapped[datetime] = mapped_column(default=_now)
    gpu_id: Mapped[str] = mapped_column(String(80), index=True)
    watts: Mapped[float] = mapped_column(Float)


class MaxLpsClusterWatt(Base):
    """Cluster-level wattage sample (about 1 Hz)."""

    __tablename__ = "maxlps_cluster_watts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ts: Mapped[datetime] = mapped_column(index=True, default=_now)
    used_kw: Mapped[float] = mapped_column(Float, default=0.0)
    gpu_kw: Mapped[float] = mapped_column(Float, default=0.0)
    overhead_kw: Mapped[float] = mapped_column(Float, default=0.0)
    available_kw: Mapped[float] = mapped_column(Float, default=0.0)
    total_kw: Mapped[float] = mapped_column(Float, default=0.0)
    rack_count: Mapped[int] = mapped_column(Integer, default=0)
    gpu_count: Mapped[int] = mapped_column(Integer, default=0)


class MaxLpsRackWatt(Base):
    """Per-rack wattage sample. GPU/shelf arrays are JSON to keep SQLite write volume down."""

    __tablename__ = "maxlps_rack_watts"
    __table_args__ = (Index("ix_maxlps_rack_watts_rack_ts", "rack_id", "ts"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ts: Mapped[datetime] = mapped_column(default=_now)
    rack_id: Mapped[str] = mapped_column(ForeignKey("maxlps_racks.id", ondelete="CASCADE"), index=True)
    shelf_kw: Mapped[float] = mapped_column(Float, default=0.0)
    gpu_kw: Mapped[float] = mapped_column(Float, default=0.0)
    overhead_kw: Mapped[float] = mapped_column(Float, default=0.0)
    allocated_kw: Mapped[float] = mapped_column(Float, default=0.0)
    gpu_watts: Mapped[list | None] = mapped_column(JSON, nullable=True)
    shelf_watts: Mapped[list | None] = mapped_column(JSON, nullable=True)


class HiddenRack(Base):
    """Operator-removed rack. Argus / MaxLPS sync skips these serials and labels."""

    __tablename__ = "hidden_racks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    serial: Mapped[str | None] = mapped_column(String(80), nullable=True, unique=True, index=True)
    label: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)


class StaffTask(Base):
    """A one-off assignment from a manager/admin to a person, shown on Task calendar."""

    __tablename__ = "staff_tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    due_date: Mapped[date] = mapped_column(Date, index=True)
    done: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    checklist: Mapped[list | None] = mapped_column(JSON, nullable=True)
    assignee_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    creator_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    updated_at: Mapped[datetime] = mapped_column(default=_now, onupdate=_now)

    assignee: Mapped[User] = relationship(foreign_keys=[assignee_id])
    creator: Mapped[User] = relationship(foreign_keys=[creator_id])


# The role hierarchy, written down exactly once. Higher number = more authority.
# Every permission check in the app is derived from this table, so adding or
# reordering a rung is a one-line change here plus its label below.
ROLE_RANK: dict[Role, int] = {
    Role.VIEWER: 0,
    Role.USER: 1,
    Role.MANAGER: 2,
    Role.ADMIN: 3,
}

ROLE_META: dict[Role, dict[str, str]] = {
    Role.ADMIN: {"label": "Admin"},
    Role.MANAGER: {"label": "Manager"},
    Role.USER: {"label": "User"},
    Role.VIEWER: {"label": "Viewer"},
}


def role_label(role: Role) -> str:
    return ROLE_META[role]["label"]


def has_rank(role: Role, floor: Role) -> bool:
    """`role` is `floor` or above -- the "manager and above" test."""
    return ROLE_RANK[role] >= ROLE_RANK[floor]


def outranks(actor: Role, target: Role) -> bool:
    """`actor` sits strictly above `target`."""
    return ROLE_RANK[actor] > ROLE_RANK[target]


def roles_high_to_low() -> list[Role]:
    """Every role, most authority first -- the order pickers should show."""
    return sorted(ROLE_RANK, key=lambda r: ROLE_RANK[r], reverse=True)


PRIORITY_META: dict[Priority, dict[str, str]] = {
    Priority.HOT: {"label": "HOT", "tone": "red"},
    Priority.HIGH: {"label": "HIGH", "tone": "orange"},
    Priority.NORMAL: {"label": "NORMAL", "tone": "slate"},
    Priority.LOW: {"label": "LOW", "tone": "graphite"},
}

# highest first
PRIORITY_RANK: dict[Priority, int] = {
    Priority.HOT: 0,
    Priority.HIGH: 1,
    Priority.NORMAL: 2,
    Priority.LOW: 3,
}

STAGE_BY_STATUS: dict[POStatus, Stage] = {
    POStatus.NEED_MATERIAL_SIZE: Stage.PENDING,
    POStatus.ORDER_MATERIAL: Stage.PENDING,
    POStatus.MATERIAL_INCOMING: Stage.PENDING,
    POStatus.WAITING_SETUP: Stage.ON_HOLD,
    POStatus.RUNNING: Stage.IN_PROGRESS,
    POStatus.DEBURR: Stage.IN_PROGRESS,
    POStatus.INSPECTION: Stage.IN_PROGRESS,
    POStatus.READY_TO_PLATE: Stage.IN_PROGRESS,
    POStatus.READY_TO_SHIP: Stage.COMPLETED,
}

# Where a card lands when it is dragged into a column, if its current status
# doesn't already belong to that column.
STAGE_DEFAULT_STATUS: dict[Stage, POStatus] = {
    Stage.PENDING: POStatus.NEED_MATERIAL_SIZE,
    Stage.ON_HOLD: POStatus.WAITING_SETUP,
    Stage.IN_PROGRESS: POStatus.RUNNING,
    Stage.COMPLETED: POStatus.READY_TO_SHIP,
}

STAGE_META: dict[Stage, dict[str, str]] = {
    Stage.PENDING: {"label": "PENDING", "tone": "slate"},
    Stage.ON_HOLD: {"label": "ON HOLD", "tone": "orange"},
    Stage.IN_PROGRESS: {"label": "IN PROGRESS", "tone": "blue"},
    Stage.COMPLETED: {"label": "COMPLETED", "tone": "green"},
}

class PredictionMarket(Base):
    """A yes/no question. Points on each side set the price and the payout."""

    __tablename__ = "prediction_markets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(160))
    detail: Mapped[str] = mapped_column(String(400), default="")
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)
    outcome: Mapped[str | None] = mapped_column(String(8), nullable=True)
    yes_points: Mapped[int] = mapped_column(Integer, default=0)
    no_points: Mapped[int] = mapped_column(Integer, default=0)
    history: Mapped[list | None] = mapped_column(JSON, nullable=True)
    created_by: Mapped[str] = mapped_column(String(36), index=True)
    creator_name: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(default=_now)
    closes_at: Mapped[datetime | None] = mapped_column(nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(nullable=True)


class PredictionPosition(Base):
    __tablename__ = "prediction_positions"
    __table_args__ = (UniqueConstraint("market_id", "user_id", name="uq_prediction_position"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    market_id: Mapped[str] = mapped_column(String(36), index=True)
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    yes_points: Mapped[int] = mapped_column(Integer, default=0)
    no_points: Mapped[int] = mapped_column(Integer, default=0)


class PredictionTrade(Base):
    __tablename__ = "prediction_trades"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    market_id: Mapped[str] = mapped_column(String(36), index=True)
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    user_name: Mapped[str] = mapped_column(String(160), default="")
    side: Mapped[str] = mapped_column(String(8))
    points: Mapped[int] = mapped_column(Integer)
    price: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(default=_now)


STATUS_META: dict[POStatus, dict[str, str]] = {
    POStatus.NEED_MATERIAL_SIZE: {"label": "Need Material Size", "tone": "slate"},
    POStatus.ORDER_MATERIAL: {"label": "Order Material", "tone": "amber"},
    POStatus.MATERIAL_INCOMING: {"label": "Material Incoming", "tone": "cyan"},
    POStatus.WAITING_SETUP: {"label": "Waiting Setup", "tone": "orange"},
    POStatus.RUNNING: {"label": "Running", "tone": "blue"},
    POStatus.DEBURR: {"label": "Deburr", "tone": "teal"},
    POStatus.INSPECTION: {"label": "Inspection", "tone": "purple"},
    POStatus.READY_TO_PLATE: {"label": "Ready to plate", "tone": "purple"},
    POStatus.READY_TO_SHIP: {"label": "Ready to ship", "tone": "green"},
}

;; Geographic IP Distribution with Zone-Based Rates Contract
;; Manages intellectual property licensing across different geographic zones with varying rates

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-unauthorized (err u102))
(define-constant err-already-exists (err u103))
(define-constant err-invalid-state (err u104))
(define-constant err-insufficient-funds (err u105))
(define-constant err-invalid-zone (err u106))
(define-constant err-license-expired (err u107))
(define-constant err-zone-not-active (err u108))
(define-constant err-invalid-rate (err u109))

;; Data Variables
(define-data-var ip-nonce uint u0)
(define-data-var zone-nonce uint u0)
(define-data-var license-nonce uint u0)

;; Geographic Zones
;; Zone types: 0=Tier1 (North America, Western Europe), 1=Tier2 (Asia-Pacific), 
;; 2=Tier3 (Latin America, Eastern Europe), 3=Tier4 (Africa, Middle East), 4=Global

(define-map geographic-zones
  { zone-id: uint }
  {
    zone-name: (string-ascii 100),
    zone-code: (string-ascii 10),
    description: (string-ascii 500),
    tier-level: uint,
    base-rate-multiplier: uint, ;; multiplier in basis points (100 = 1x, 150 = 1.5x)
    is-active: bool,
    created-by: principal
  }
)

;; IP Assets
(define-map ip-assets
  { ip-id: uint }
  {
    owner: principal,
    title: (string-ascii 200),
    description: (string-ascii 500),
    asset-type: (string-ascii 50), ;; music, video, software, patent, etc.
    base-price: uint, ;; base price in micro-STX
    is-active: bool,
    total-revenue: uint,
    license-count: uint
  }
)

;; Zone-specific rates for IP assets
(define-map ip-zone-rates
  { ip-id: uint, zone-id: uint }
  {
    custom-rate: uint, ;; custom rate in micro-STX (0 = use calculated rate)
    rate-type: uint, ;; 0=calculated, 1=custom, 2=free, 3=blocked
    usage-limit: uint, ;; max uses allowed (0 = unlimited)
    current-usage: uint,
    total-revenue: uint
  }
)

;; Licenses issued for IP in specific zones
(define-map licenses
  { license-id: uint }
  {
    ip-id: uint,
    zone-id: uint,
    licensee: principal,
    license-type: uint, ;; 0=single-use, 1=time-based, 2=unlimited
    amount-paid: uint,
    duration-days: uint,
    uses-remaining: uint,
    issued-at: uint,
    expires-at: uint,
    is-active: bool,
    usage-count: uint
  }
)

(define-map license-usage-log
  { license-id: uint, usage-id: uint }
  {
    used-at: uint,
    usage-type: (string-ascii 100),
    metadata: (string-ascii 500)
  }
)

;; Revenue distribution tracking
(define-map revenue-by-zone
  { ip-id: uint, zone-id: uint }
  { total-revenue: uint, license-count: uint }
)

;; Geographic Zone Management
(define-public (create-zone
    (zone-name (string-ascii 100))
    (zone-code (string-ascii 10))
    (description (string-ascii 500))
    (tier-level uint)
    (base-rate-multiplier uint)
  )
  (let
    (
      (new-id (+ (var-get zone-nonce) u1))
    )
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (asserts! (> base-rate-multiplier u0) err-invalid-rate)
    
    (map-set geographic-zones
      { zone-id: new-id }
      {
        zone-name: zone-name,
        zone-code: zone-code,
        description: description,
        tier-level: tier-level,
        base-rate-multiplier: base-rate-multiplier,
        is-active: true,
        created-by: tx-sender
      }
    )
    
    (var-set zone-nonce new-id)
    (ok new-id)
  )
)

(define-public (update-zone-status (zone-id uint) (is-active bool))
  (let
    (
      (zone (unwrap! (map-get? geographic-zones { zone-id: zone-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    
    (map-set geographic-zones
      { zone-id: zone-id }
      (merge zone { is-active: is-active })
    )
    (ok true)
  )
)

;; IP Asset Management
(define-public (register-ip-asset
    (title (string-ascii 200))
    (description (string-ascii 500))
    (asset-type (string-ascii 50))
    (base-price uint)
  )
  (let
    (
      (new-id (+ (var-get ip-nonce) u1))
    )
    (asserts! (> base-price u0) err-invalid-rate)
    
    (map-set ip-assets
      { ip-id: new-id }
      {
        owner: tx-sender,
        title: title,
        description: description,
        asset-type: asset-type,
        base-price: base-price,
        is-active: true,
        total-revenue: u0,
        license-count: u0
      }
    )
    
    (var-set ip-nonce new-id)
    (ok new-id)
  )
)

(define-public (update-ip-status (ip-id uint) (is-active bool))
  (let
    (
      (ip (unwrap! (map-get? ip-assets { ip-id: ip-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get owner ip)) err-unauthorized)
    
    (map-set ip-assets
      { ip-id: ip-id }
      (merge ip { is-active: is-active })
    )
    (ok true)
  )
)

;; Set custom rate for IP in specific zone
(define-public (set-zone-rate
    (ip-id uint)
    (zone-id uint)
    (rate-type uint)
    (custom-rate uint)
    (usage-limit uint)
  )
  (let
    (
      (ip (unwrap! (map-get? ip-assets { ip-id: ip-id }) err-not-found))
      (zone (unwrap! (map-get? geographic-zones { zone-id: zone-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get owner ip)) err-unauthorized)
    (asserts! (get is-active zone) err-zone-not-active)
    
    (map-set ip-zone-rates
      { ip-id: ip-id, zone-id: zone-id }
      {
        custom-rate: custom-rate,
        rate-type: rate-type,
        usage-limit: usage-limit,
        current-usage: u0,
        total-revenue: u0
      }
    )
    (ok true)
  )
)

;; Calculate license price based on zone
(define-private (calculate-zone-price (base-price uint) (zone-multiplier uint))
  (/ (* base-price zone-multiplier) u100)
)

;; Purchase License for IP in specific zone
(define-public (purchase-license
    (ip-id uint)
    (zone-id uint)
    (license-type uint)
    (duration-days uint)
    (requested-uses uint)
  )
  (let
    (
      (ip (unwrap! (map-get? ip-assets { ip-id: ip-id }) err-not-found))
      (zone (unwrap! (map-get? geographic-zones { zone-id: zone-id }) err-not-found))
      (zone-rate (map-get? ip-zone-rates { ip-id: ip-id, zone-id: zone-id }))
      (new-license-id (+ (var-get license-nonce) u1))
      (current-time (unwrap-panic (get-stacks-block-info? time u0)))
      (expiry-time (+ current-time (* duration-days u86400)))
      (final-price (match zone-rate
        rate-data (if (is-eq (get rate-type rate-data) u1)
                    (get custom-rate rate-data)
                    (calculate-zone-price (get base-price ip) (get base-rate-multiplier zone)))
        (calculate-zone-price (get base-price ip) (get base-rate-multiplier zone))
      ))
    )
    (asserts! (get is-active ip) err-invalid-state)
    (asserts! (get is-active zone) err-zone-not-active)
    
    ;; Check if zone is blocked
    (asserts! 
      (match zone-rate
        rate-data (not (is-eq (get rate-type rate-data) u3))
        true
      )
      err-zone-not-active
    )
    
    ;; Transfer payment
    (try! (stx-transfer? final-price tx-sender (get owner ip)))
    
    ;; Create license
    (map-set licenses
      { license-id: new-license-id }
      {
        ip-id: ip-id,
        zone-id: zone-id,
        licensee: tx-sender,
        license-type: license-type,
        amount-paid: final-price,
        duration-days: duration-days,
        uses-remaining: (if (is-eq license-type u0) requested-uses u0),
        issued-at: current-time,
        expires-at: (if (is-eq license-type u1) expiry-time u0),
        is-active: true,
        usage-count: u0
      }
    )
    
    ;; Update IP statistics
    (map-set ip-assets
      { ip-id: ip-id }
      (merge ip {
        total-revenue: (+ (get total-revenue ip) final-price),
        license-count: (+ (get license-count ip) u1)
      })
    )
    
    ;; Update zone-specific revenue
    (match (map-get? revenue-by-zone { ip-id: ip-id, zone-id: zone-id })
      existing (map-set revenue-by-zone
        { ip-id: ip-id, zone-id: zone-id }
        {
          total-revenue: (+ (get total-revenue existing) final-price),
          license-count: (+ (get license-count existing) u1)
        }
      )
      (map-set revenue-by-zone
        { ip-id: ip-id, zone-id: zone-id }
        { total-revenue: final-price, license-count: u1 }
      )
    )
    
    (var-set license-nonce new-license-id)
    (ok new-license-id)
  )
)

;; Record license usage
(define-public (record-usage
    (license-id uint)
    (usage-type (string-ascii 100))
    (metadata (string-ascii 500))
  )
  (let
    (
      (license (unwrap! (map-get? licenses { license-id: license-id }) err-not-found))
      (current-time (unwrap-panic (get-stacks-block-info? time u0)))
      (new-usage-id (+ (get usage-count license) u1))
    )
    (asserts! (is-eq tx-sender (get licensee license)) err-unauthorized)
    (asserts! (get is-active license) err-invalid-state)
    
    ;; Check expiry for time-based licenses
    (asserts! 
      (if (is-eq (get license-type license) u1)
        (< current-time (get expires-at license))
        true
      )
      err-license-expired
    )
    
    ;; Check uses remaining for single-use licenses
    (asserts! 
      (if (is-eq (get license-type license) u0)
        (> (get uses-remaining license) u0)
        true
      )
      err-license-expired
    )
    
    ;; Record usage
    (map-set license-usage-log
      { license-id: license-id, usage-id: new-usage-id }
      {
        used-at: current-time,
        usage-type: usage-type,
        metadata: metadata
      }
    )
    
    ;; Update license
    (map-set licenses
      { license-id: license-id }
      (merge license {
        usage-count: new-usage-id,
        uses-remaining: (if (is-eq (get license-type license) u0)
                          (- (get uses-remaining license) u1)
                          (get uses-remaining license))
      })
    )
    
    (ok new-usage-id)
  )
)

;; Revoke license
(define-public (revoke-license (license-id uint))
  (let
    (
      (license (unwrap! (map-get? licenses { license-id: license-id }) err-not-found))
      (ip (unwrap! (map-get? ip-assets { ip-id: (get ip-id license) }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get owner ip)) err-unauthorized)
    
    (map-set licenses
      { license-id: license-id }
      (merge license { is-active: false })
    )
    (ok true)
  )
)

;; Read-Only Functions
(define-read-only (get-zone (zone-id uint))
  (map-get? geographic-zones { zone-id: zone-id })
)

(define-read-only (get-ip-asset (ip-id uint))
  (map-get? ip-assets { ip-id: ip-id })
)

(define-read-only (get-zone-rate (ip-id uint) (zone-id uint))
  (map-get? ip-zone-rates { ip-id: ip-id, zone-id: zone-id })
)

(define-read-only (get-license (license-id uint))
  (map-get? licenses { license-id: license-id })
)

(define-read-only (get-license-usage (license-id uint) (usage-id uint))
  (map-get? license-usage-log { license-id: license-id, usage-id: usage-id })
)

(define-read-only (get-zone-revenue (ip-id uint) (zone-id uint))
  (map-get? revenue-by-zone { ip-id: ip-id, zone-id: zone-id })
)

(define-read-only (calculate-license-price (ip-id uint) (zone-id uint))
  (let
    (
      (ip (unwrap! (map-get? ip-assets { ip-id: ip-id }) err-not-found))
      (zone (unwrap! (map-get? geographic-zones { zone-id: zone-id }) err-not-found))
      (zone-rate (map-get? ip-zone-rates { ip-id: ip-id, zone-id: zone-id }))
    )
    (ok (match zone-rate
      rate-data (if (is-eq (get rate-type rate-data) u1)
                  (get custom-rate rate-data)
                  (calculate-zone-price (get base-price ip) (get base-rate-multiplier zone)))
      (calculate-zone-price (get base-price ip) (get base-rate-multiplier zone))
    ))
  )
)

(define-read-only (is-license-valid (license-id uint))
  (match (map-get? licenses { license-id: license-id })
    license (let
      (
        (current-time (unwrap-panic (get-stacks-block-info? time u0)))
      )
      (ok (and
        (get is-active license)
        (if (is-eq (get license-type license) u1)
          (< current-time (get expires-at license))
          true)
        (if (is-eq (get license-type license) u0)
          (> (get uses-remaining license) u0)
          true)
      ))
    )
    err-not-found
  )
)

(define-read-only (get-current-nonces)
  (ok {
    ip-nonce: (var-get ip-nonce),
    zone-nonce: (var-get zone-nonce),
    license-nonce: (var-get license-nonce)
  })
)
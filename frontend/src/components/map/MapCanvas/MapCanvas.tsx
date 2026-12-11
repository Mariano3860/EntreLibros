import type {
  MapActivityPoint,
  MapBoundingBox,
  MapCornerPin,
  MapLayerToggles,
  MapPin,
  MapPublicationPin,
} from '@api/map/map.types'
import { useTheme } from '@contexts/theme/ThemeContext'
import { divIcon, type Map as LeafletMap } from 'leaflet'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet'

import 'leaflet/dist/leaflet.css'

import styles from './MapCanvas.module.scss'

const userLocationIcon = divIcon({
  className: styles.userLocationIcon,
  iconSize: [34, 34],
  iconAnchor: [17, 17],
  html: `<span class="${styles.userLocationIconInner}" aria-hidden="true">
    <svg viewBox="0 0 24 24" focusable="false">
      <path d="M12 21s7-6.1 7-12A7 7 0 1 0 5 9c0 5.9 7 12 7 12Z" />
      <circle cx="12" cy="9" r="2.5" />
    </svg>
  </span>`,
})

type MapPinKind = 'corner' | 'publication'

const pinClassNames: Record<MapPinKind, string> = {
  corner: styles.cornerPin,
  publication: styles.publicationPin,
}

// Construye el icono del marcador según su tipo y si está seleccionado.
const createMapPinIcon = (kind: MapPinKind, selected = false) => {
  const iconSize = selected ? 42 : 32
  const selectedClass = selected ? ` ${styles.selectedPin}` : ''
  return divIcon({
    className: styles.mapPinContainer,
    iconSize: [iconSize, iconSize],
    iconAnchor: [iconSize / 2, iconSize],
    popupAnchor: [0, -iconSize],
    html: `<span class="${styles.mapPin} ${pinClassNames[kind]}${selectedClass}" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path class="${styles.pinShape}" d="M12 21s7-6.1 7-12A7 7 0 1 0 5 9c0 5.9 7 12 7 12Z"/>
        <circle class="${styles.pinCenter}" cx="12" cy="9" r="2.5"/>
      </svg>
    </span>`,
  })
}

const mapTileUrls = {
  dark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  light:
    'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
} as const

const mapTileAttribution =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors &copy; <a href="https://www.esri.com/en-us/legal/terms/use-of-esri-data" target="_blank" rel="noreferrer">Esri</a>'

type MapCanvasProps = {
  bbox: MapBoundingBox
  corners: MapCornerPin[]
  publications: MapPublicationPin[]
  activity: MapActivityPoint[]
  layers: MapLayerToggles
  selectedPin: MapPin | null
  focusRequest?: number
  locationFocusRequest?: number
  onSelectPin: (pin: MapPin) => void
  isLoading: boolean
  isFetching: boolean
  isEmpty: boolean
  userLocation?: { latitude: number; longitude: number } | null
  radiusKm?: number | null
  onViewportChange?: (bbox: MapBoundingBox) => void
  className?: string
}

const areBoundsEquivalent = (left: MapBoundingBox, right: MapBoundingBox) =>
  Math.abs(left.north - right.north) < 0.00001 &&
  Math.abs(left.south - right.south) < 0.00001 &&
  Math.abs(left.east - right.east) < 0.00001 &&
  Math.abs(left.west - right.west) < 0.00001

// Convierte los límites visibles de Leaflet al formato utilizado por la API.
const getMapBounds = (map: LeafletMap): MapBoundingBox | null => {
  if (typeof map.getBounds !== 'function') return null
  const bounds = map.getBounds()
  return {
    north: bounds.getNorth(),
    south: bounds.getSouth(),
    east: bounds.getEast(),
    west: bounds.getWest(),
  }
}

const BoundsController = ({
  bbox,
  onViewportChange,
}: {
  bbox: MapBoundingBox
  onViewportChange?: (bbox: MapBoundingBox) => void
}) => {
  const map = useMap()
  const lastAppliedBboxRef = useRef<MapBoundingBox | null>(null)
  const ignoreNextViewportRef = useRef(false)

  useEffect(() => {
    const currentBbox = getMapBounds(map)
    const lastAppliedBbox = lastAppliedBboxRef.current
    const shouldFit =
      lastAppliedBbox === null ||
      (currentBbox !== null &&
        !areBoundsEquivalent(currentBbox, bbox) &&
        !areBoundsEquivalent(lastAppliedBbox, bbox))

    if (!shouldFit) {
      lastAppliedBboxRef.current = bbox
      return
    }

    const southWest: [number, number] = [bbox.south, bbox.west]
    const northEast: [number, number] = [bbox.north, bbox.east]
    ignoreNextViewportRef.current = true
    map.fitBounds([southWest, northEast], { padding: [16, 16] })
    lastAppliedBboxRef.current = bbox
  }, [map, bbox])

  useEffect(() => {
    if (!onViewportChange || typeof map.on !== 'function') return
    const report = () => {
      if (ignoreNextViewportRef.current) {
        ignoreNextViewportRef.current = false
        return
      }
      const nextBbox = getMapBounds(map)
      if (!nextBbox) return
      lastAppliedBboxRef.current = nextBbox
      onViewportChange(nextBbox)
    }
    map.on('moveend zoomend', report)
    return () => {
      map.off('moveend zoomend', report)
    }
  }, [map, onViewportChange])

  return null
}

const LocationController = ({
  userLocation,
  focusRequest,
}: {
  userLocation: { latitude: number; longitude: number } | null
  focusRequest: number
}) => {
  const map = useMap()
  const lastCenteredLocationRef = useRef<{
    latitude: number
    longitude: number
  } | null>(null)
  const lastFocusRequestRef = useRef(0)

  useEffect(() => {
    if (!userLocation) return
    const lastCenteredLocation = lastCenteredLocationRef.current
    const coordinatesChanged =
      lastCenteredLocation === null ||
      lastCenteredLocation.latitude !== userLocation.latitude ||
      lastCenteredLocation.longitude !== userLocation.longitude
    const hasExplicitFocusRequest = focusRequest > lastFocusRequestRef.current

    // Query refetches can recreate the location object without a new position.
    // Re-centering in that case would override an in-progress user pan.
    // An explicit "my location" action must still center the map when the
    // device position is the same as the saved profile location.
    if (!coordinatesChanged && !hasExplicitFocusRequest) return

    map.setView(
      [userLocation.latitude, userLocation.longitude],
      map.getZoom(),
      {
        animate: false,
      }
    )
    lastCenteredLocationRef.current = userLocation
    lastFocusRequestRef.current = focusRequest
  }, [focusRequest, map, userLocation])

  return null
}

const SelectedPinController = ({
  selectedPin,
  focusRequest,
}: {
  selectedPin: MapPin | null
  focusRequest: number
}) => {
  const map = useMap()
  const selectedPinRef = useRef(selectedPin)

  useEffect(() => {
    selectedPinRef.current = selectedPin
  }, [selectedPin])

  useEffect(() => {
    if (focusRequest <= 0) return
    const pin = selectedPinRef.current
    if (pin?.type !== 'corner') return

    map.flyTo([pin.data.lat, pin.data.lon], Math.max(map.getZoom(), 15), {
      animate: true,
      duration: 0.6,
    })
  }, [map, focusRequest])

  return null
}

const MapControls = ({
  bbox,
  userLocation,
}: {
  bbox: MapBoundingBox
  userLocation: { latitude: number; longitude: number } | null
}) => {
  const map = useMap()
  const { t } = useTranslation()

  const centerMap = () => {
    if (userLocation) {
      map.setView(
        [userLocation.latitude, userLocation.longitude],
        map.getZoom(),
        {
          animate: true,
        }
      )
      return
    }

    const southWest: [number, number] = [bbox.south, bbox.west]
    const northEast: [number, number] = [bbox.north, bbox.east]
    map.fitBounds([southWest, northEast], { padding: [16, 16], animate: true })
  }

  return (
    <div className={styles.controls} aria-label={t('map.controls.label')}>
      <button
        type="button"
        aria-label={t('map.controls.zoomIn')}
        onClick={() => map.zoomIn()}
      >
        ＋
      </button>
      <button
        type="button"
        aria-label={t('map.controls.zoomOut')}
        onClick={() => map.zoomOut()}
      >
        −
      </button>
      <button
        type="button"
        aria-label={t('map.controls.center')}
        onClick={centerMap}
      >
        ⌖
      </button>
    </div>
  )
}

const resolvePublicationPosition = (
  publication: MapPublicationPin,
  cornerLookup: Map<string, MapCornerPin>
): [number, number] => {
  const corner = cornerLookup.get(publication.cornerId)
  const lat = publication.lat ?? corner?.lat ?? 0
  const lon = publication.lon ?? corner?.lon ?? 0
  return [lat, lon]
}

const cornerToPin = (corner: MapCornerPin): MapPin => ({
  type: 'corner',
  data: corner,
})

const publicationToPin = (publication: MapPublicationPin): MapPin => ({
  type: 'publication',
  data: publication,
})

// Renderiza el mapa y sincroniza marcadores, selección y área visible con la página.
export const MapCanvas = ({
  bbox,
  corners,
  publications,
  layers,
  selectedPin,
  focusRequest = 0,
  locationFocusRequest = 0,
  onSelectPin,
  isLoading,
  isFetching,
  isEmpty,
  userLocation = null,
  radiusKm = null,
  onViewportChange,
  className = '',
}: MapCanvasProps) => {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const center = useMemo(() => {
    const lat = (bbox.north + bbox.south) / 2
    const lon = (bbox.east + bbox.west) / 2
    return [lat, lon] as [number, number]
  }, [bbox])

  const cornerLookup = useMemo(
    () => new Map(corners.map((corner) => [corner.id, corner])),
    [corners]
  )

  const cornerPins = useMemo(() => {
    if (!layers.corners) return []
    return corners.map((corner) => {
      const isSelected =
        selectedPin?.type === 'corner' && selectedPin.data.id === corner.id
      return (
        <Marker
          key={corner.id}
          position={[corner.lat, corner.lon]}
          icon={createMapPinIcon(
            corner.status === 'paused' ? 'publication' : 'corner',
            isSelected
          )}
          title={corner.name}
          eventHandlers={{
            click: () => onSelectPin(cornerToPin(corner)),
          }}
        >
          <Tooltip
            direction="top"
            offset={[0, -12]}
            sticky
            className={styles.tooltip}
            permanent={isSelected}
          >
            <div className={styles.tooltipContent}>
              <strong>{corner.name}</strong>
              <span>{corner.barrio}</span>
            </div>
          </Tooltip>
        </Marker>
      )
    })
  }, [corners, layers.corners, onSelectPin, selectedPin])

  const publicationPins = useMemo(() => {
    if (!layers.publications) return []
    return publications.map((publication) => {
      const [lat, lon] = resolvePublicationPosition(publication, cornerLookup)
      const isSelected =
        selectedPin?.type === 'publication' &&
        selectedPin.data.id === publication.id

      return (
        <Marker
          key={publication.id}
          position={[lat, lon]}
          icon={createMapPinIcon('publication', isSelected)}
          title={publication.title}
          eventHandlers={{
            click: () => onSelectPin(publicationToPin(publication)),
          }}
        >
          <Tooltip
            direction="top"
            offset={[0, -10]}
            sticky
            className={styles.tooltip}
            permanent={isSelected}
          >
            <div className={styles.tooltipContent}>
              <strong>{publication.title}</strong>
              <span>{publication.authors[0] ?? ''}</span>
              <span className={styles.tooltipMeta}>
                {publication.distanceKm === null
                  ? t('map.publications.distanceUnavailable')
                  : t('map.publications.distance', {
                      count: publication.distanceKm,
                    })}
              </span>
            </div>
          </Tooltip>
        </Marker>
      )
    })
  }, [
    cornerLookup,
    layers.publications,
    onSelectPin,
    publications,
    selectedPin,
    t,
  ])

  return (
    <div
      className={`${styles.canvas} ${className}`}
      data-map-theme={theme}
      role="presentation"
      data-testid="map-canvas"
    >
      <MapContainer
        center={center}
        zoom={13}
        className={styles.mapRoot}
        zoomControl={false}
        scrollWheelZoom
      >
        <BoundsController bbox={bbox} onViewportChange={onViewportChange} />
        <LocationController
          userLocation={userLocation}
          focusRequest={locationFocusRequest}
        />
        <SelectedPinController
          selectedPin={selectedPin}
          focusRequest={focusRequest}
        />
        <MapControls bbox={bbox} userLocation={userLocation} />
        <TileLayer url={mapTileUrls[theme]} attribution={mapTileAttribution} />
        {userLocation ? (
          <>
            {radiusKm !== null ? (
              <Circle
                center={[userLocation.latitude, userLocation.longitude]}
                radius={radiusKm * 1000}
                pathOptions={{
                  color: 'var(--color-info)',
                  fillColor: 'var(--color-info)',
                  fillOpacity: 0.1,
                  weight: 3,
                  dashArray: '6 8',
                }}
              />
            ) : null}
            <CircleMarker
              center={[userLocation.latitude, userLocation.longitude]}
              radius={18}
              pathOptions={{
                color: 'var(--color-info)',
                fillColor: 'var(--color-info)',
                fillOpacity: 0.18,
                weight: 2,
              }}
              className={styles.userLocationMarker}
            />
            <Marker
              position={[userLocation.latitude, userLocation.longitude]}
              icon={userLocationIcon}
              title={t('map.location.youAreHere', {
                defaultValue: 'Tu ubicación aproximada',
              })}
            >
              <Tooltip direction="top" offset={[0, -17]}>
                {t('map.location.youAreHere')}
              </Tooltip>
            </Marker>
          </>
        ) : null}
        {cornerPins}
        {publicationPins}
      </MapContainer>

      {isLoading || isFetching ? (
        <div className={styles.overlay} aria-live="polite">
          {t('map.status.loading')}
        </div>
      ) : null}

      {isEmpty && !isLoading && !isFetching ? (
        <div className={styles.overlay}>{t('map.empty.description')}</div>
      ) : null}
    </div>
  )
}

import { fireEvent, screen, waitFor } from '@testing-library/react'
import { useTranslation } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { UpdateProfileRequest } from '@src/api/user/profile.types'

vi.mock('@src/utils/runtimeEnv', () => ({
  isApiMockMode: () => false,
}))

const profile = {
  id: 7,
  name: 'Mariano',
  alias: 'Mariano',
  email: 'mariano@example.com',
  language: 'es',
  profileDescription: 'Lector de prueba',
  profilePhoto: null,
  profileVisibility: 'public' as const,
  locationVisibility: 'city' as const,
  location: null,
  interests: ['fiction' as const],
  country: 'Argentina' as const,
  city: 'Buenos Aires',
  neighborhood: 'Palermo',
  street: 'Av. Santa Fe 1234',
}

const { fetchProfile, updateProfile } = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  updateProfile: vi.fn(),
}))
const { cropProfilePhotoToSquare } = vi.hoisted(() => ({
  cropProfilePhotoToSquare: vi.fn(),
}))

fetchProfile.mockResolvedValue(profile)
const mockUpdatedProfile = (input: UpdateProfileRequest) => ({
  ...profile,
  ...input,
  profileDescription: input.description ?? profile.profileDescription,
})

updateProfile.mockImplementation(async (input) => mockUpdatedProfile(input))

const installFileReader = (result: string) => {
  const originalFileReader = globalThis.FileReader
  class FileReaderMock {
    public result: string | null = result
    public onload: null | (() => void) = null
    public onerror: null | (() => void) = null

    public readAsDataURL() {
      this.onload?.()
    }
  }
  globalThis.FileReader = FileReaderMock as unknown as typeof FileReader
  return () => {
    globalThis.FileReader = originalFileReader
  }
}

vi.mock('@src/api/user/profile.service', () => ({
  fetchProfile,
  profileQueryKeys: {
    current: (userId: number | undefined) => ['profile', userId],
  },
  updateProfile,
}))

vi.mock('@src/pages/profile/profilePhoto', async () => {
  const actual = await vi.importActual<
    typeof import('@src/pages/profile/profilePhoto')
  >('@src/pages/profile/profilePhoto')
  return { ...actual, cropProfilePhotoToSquare }
})

import { ProfilePage } from '@src/pages/profile/ProfilePage'

import { renderWithProviders } from '../../test-utils'

describe('ProfilePage in real API mode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchProfile.mockResolvedValue(profile)
    updateProfile.mockImplementation(async (input) => mockUpdatedProfile(input))
    cropProfilePhotoToSquare.mockResolvedValue('data:image/png;base64,cropped')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('loads and persists profile edits through the API contract', async () => {
    renderWithProviders(<ProfilePage />)

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
    )

    fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Mariano Actualizado' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ alias: 'Mariano Actualizado' })
    )
    expect(
      await screen.findByRole('heading', { name: 'Mariano Actualizado' })
    ).toBeVisible()
  })

  test('saves location precision without resending legacy profile values', async () => {
    fetchProfile.mockResolvedValue({
      ...profile,
      interests: ['fiction', 'classics', 'contemporary'],
      neighborhood: 'Villa Urquiza',
    })
    renderWithProviders(<ProfilePage />)
    await screen.findByRole('heading', { name: 'Mariano' })
    fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
    fireEvent.change(screen.getByLabelText('profile.locationVisibility'), {
      target: { value: 'country' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith({
        locationVisibility: 'country',
      })
    )
  })

  test('persists photo, interests, structured location and privacy levels', async () => {
    const restoreFileReader = installFileReader(
      'data:image/png;base64,ZmFrZQ=='
    )

    try {
      renderWithProviders(<ProfilePage />)
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
      )

      fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
      fireEvent.change(screen.getByLabelText('profile.photo'), {
        target: {
          files: [new File(['photo'], 'avatar.png', { type: 'image/png' })],
        },
      })
      await screen.findByText('Ajustá el encuadre')
      fireEvent.click(screen.getByLabelText('Fantasía'))
      fireEvent.change(screen.getByLabelText('profile.neighborhood'), {
        target: { value: 'Chacarita' },
      })
      fireEvent.change(
        screen.getByRole('textbox', { name: /profile.street/ }),
        {
          target: { value: 'Av. Corrientes 1234' },
        }
      )
      fireEvent.change(screen.getByLabelText('profile.locationVisibility'), {
        target: { value: 'neighborhood' },
      })
      fireEvent.change(screen.getByLabelText('profile.visibility'), {
        target: { value: 'private' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

      await waitFor(() => expect(updateProfile).toHaveBeenCalled())
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          profilePhoto: 'data:image/png;base64,cropped',
          interests: ['fiction', 'fantasy'],
          neighborhood: 'Chacarita',
          street: 'Av. Corrientes 1234',
          locationVisibility: 'neighborhood',
          profileVisibility: 'private',
        })
      )
    } finally {
      restoreFileReader()
    }
  })

  test('localizes persisted interest keys when the application language changes', async () => {
    fetchProfile.mockResolvedValue({
      ...profile,
      interests: ['fiction', 'history'],
    })

    const { rerender } = renderWithProviders(<ProfilePage />)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
    )

    expect(screen.getAllByText('Ficción').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Historia').length).toBeGreaterThan(0)

    await useTranslation().i18n.changeLanguage('en')
    rerender(<ProfilePage />)

    expect(screen.getAllByText('Fiction').length).toBeGreaterThan(0)
    expect(screen.getAllByText('History').length).toBeGreaterThan(0)
  })

  test('localizes the profile editor without translating persisted user data', async () => {
    await useTranslation().i18n.changeLanguage('en')
    renderWithProviders(<ProfilePage />)

    expect(
      await screen.findByRole('heading', { name: 'Mariano' })
    ).toBeVisible()
    expect(screen.getAllByText('Fiction').length).toBeGreaterThan(0)

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit profile' })[0])
    expect(screen.getByRole('heading', { name: 'Edit profile' })).toBeVisible()
    expect(screen.getByLabelText('Name')).toHaveValue('Mariano')
    expect(screen.getByLabelText('Description')).toHaveValue('Lector de prueba')
    expect(screen.getByLabelText('Profile photo')).toBeInTheDocument()
    expect(screen.getAllByText('Reading interests').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeVisible()
  })

  test('replaces an existing photo and can select the same filename again', async () => {
    const profileWithPhoto = {
      ...profile,
      profilePhoto: 'data:image/png;base64,old-photo',
    }
    fetchProfile.mockResolvedValue(profileWithPhoto)
    updateProfile.mockImplementation(async (input) => ({
      ...profileWithPhoto,
      profilePhoto: input.profilePhoto,
    }))
    const restoreFileReader = installFileReader(
      'data:image/png;base64,new-photo'
    )

    try {
      renderWithProviders(<ProfilePage />)
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
      )

      fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
      const input = screen.getByLabelText('profile.photo') as HTMLInputElement
      const file = new File(['photo'], 'portrait.png', {
        type: 'image/png',
      })
      fireEvent.change(input, { target: { files: [file] } })
      await screen.findByText('Ajustá el encuadre')
      expect(input.value).toBe('')
      fireEvent.change(screen.getByRole('slider', { name: 'Horizontal' }), {
        target: { value: '80' },
      })
      expect(screen.getByRole('slider', { name: 'Horizontal' })).toHaveValue(
        '80'
      )
      fireEvent.change(input, { target: { files: [file] } })
      await screen.findByRole('slider', { name: 'Horizontal' })
      expect(input.value).toBe('')

      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
      await waitFor(() => expect(updateProfile).toHaveBeenCalled())
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          profilePhoto: 'data:image/png;base64,cropped',
        })
      )
    } finally {
      restoreFileReader()
    }
  })

  test('keeps the persisted photo when an invalid replacement is selected', async () => {
    const profileWithPhoto = {
      ...profile,
      profilePhoto: 'data:image/png;base64,old-photo',
    }
    fetchProfile.mockResolvedValue(profileWithPhoto)

    renderWithProviders(<ProfilePage />)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
    )
    fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))

    const photoLabel = screen.getByText('profile.photo')
    const nameInput = screen.getByLabelText('Nombre')
    expect(
      photoLabel.compareDocumentPosition(nameInput) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    fireEvent.change(screen.getByLabelText('profile.photo'), {
      target: {
        files: [
          new File(['not-an-image'], 'avatar.txt', { type: 'text/plain' }),
        ],
      },
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Elegí una imagen JPG, PNG o WebP de hasta 5 MB.'
    )
    expect(
      screen.getByRole('button', { name: 'Guardar cambios' })
    ).not.toBeDisabled()
    expect(
      Array.from(document.querySelectorAll('img')).some(
        (image) => image.getAttribute('src') === profileWithPhoto.profilePhoto
      )
    ).toBe(true)
  })

  test('keeps the persisted photo after the server rejects a replacement', async () => {
    const profileWithPhoto = {
      ...profile,
      profilePhoto: 'data:image/png;base64,old-photo',
    }
    fetchProfile.mockResolvedValue(profileWithPhoto)
    updateProfile.mockRejectedValueOnce(new Error('network down'))
    const restoreFileReader = installFileReader(
      'data:image/png;base64,new-photo'
    )

    try {
      renderWithProviders(<ProfilePage />)
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
      )
      fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
      fireEvent.change(screen.getByLabelText('profile.photo'), {
        target: {
          files: [
            new File(['photo'], 'replacement.png', { type: 'image/png' }),
          ],
        },
      })
      await screen.findByText('Ajustá el encuadre')
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          'No se pudieron guardar los cambios.'
        )
      )
      expect(
        Array.from(document.querySelectorAll('img')).some(
          (image) => image.getAttribute('src') === profileWithPhoto.profilePhoto
        )
      ).toBe(true)
    } finally {
      restoreFileReader()
    }
  })

  test('sends null when removing an existing photo', async () => {
    const profileWithPhoto = {
      ...profile,
      profilePhoto: 'data:image/png;base64,old-photo',
    }
    fetchProfile.mockResolvedValue(profileWithPhoto)
    updateProfile.mockImplementation(async (input) => ({
      ...profileWithPhoto,
      profilePhoto: input.profilePhoto,
    }))

    renderWithProviders(<ProfilePage />)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
    )
    fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
    fireEvent.click(screen.getByRole('button', { name: 'profile.removePhoto' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ profilePhoto: null })
    )
  })

  test('discards a pending replacement when the editor is cancelled', async () => {
    const profileWithPhoto = {
      ...profile,
      profilePhoto: 'data:image/png;base64,old-photo',
    }
    fetchProfile.mockResolvedValue(profileWithPhoto)
    const restoreFileReader = installFileReader(
      'data:image/png;base64,new-photo'
    )

    try {
      renderWithProviders(<ProfilePage />)
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
      )
      fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
      fireEvent.change(screen.getByLabelText('profile.photo'), {
        target: {
          files: [new File(['photo'], 'portrait.png', { type: 'image/png' })],
        },
      })
      await screen.findByText('Ajustá el encuadre')
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
      fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))

      expect(screen.queryByText('Ajustá el encuadre')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    } finally {
      restoreFileReader()
    }
  })

  test('rejects invalid photos and exposes API save errors', async () => {
    renderWithProviders(<ProfilePage />)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Mariano' })).toBeVisible()
    )

    fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
    fireEvent.change(screen.getByLabelText('profile.photo'), {
      target: {
        files: [
          new File(['not-an-image'], 'avatar.txt', { type: 'text/plain' }),
        ],
      },
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Elegí una imagen JPG, PNG o WebP de hasta 5 MB.'
    )
    expect(
      screen.getByRole('button', { name: 'Guardar cambios' })
    ).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.click(screen.getByRole('button', { name: /Editar perfil/ }))
    updateProfile.mockRejectedValueOnce(new Error('network down'))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'No se pudieron guardar los cambios.'
      )
    )
  })
})

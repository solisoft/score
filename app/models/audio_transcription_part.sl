# One piece of the sound of a song sent to be written down (#1259,
# AudioTranscription): the editor cuts its WAV below the server's body cap,
# and the transcriber puts the pieces back together. Kept in SoliDB's blob
# store, read by the transcriber only, let go once the song is written
# down or failed.
const AUDIO_TRANSCRIPTION_BLOBS = "audio_transcription_sound"

class AudioTranscriptionPart < Model
  uploader(
    "sound",
    {
      "content_types": [
        "audio/wav",
        "audio/x-wav",
        "audio/wave",
        "application/octet-stream"
      ],
      "max_size": AUDIO_TRANSCRIPTION_PART_BYTES,
      "collection": AUDIO_TRANSCRIPTION_BLOBS
    }
  )
  validates("transcription_id", {"presence": true})

  # Its bytes streamed to `req` (the transcriber's).
  def sound_response(req)
    solidb_blob_response(AudioTranscriptionPart.blobs, AUDIO_TRANSCRIPTION_BLOBS, @sound_blob_id, req, {
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store"
    })
  end

  # It gone, its bytes with it; bytes the store no longer has are gone
  # already (as ScoreTake#remove).
  def remove
    try
      @detach_sound unless @sound_blob_id.nil?
      @delete
    catch error
      throw error unless str(error).contains("404")

      @sound_blob_id = nil
      @save
      @delete
    end
  end

  # The SoliDB client the uploader stores the parts with.
  static def blobs
    __soli_resolve_solidb_client()
  end
end

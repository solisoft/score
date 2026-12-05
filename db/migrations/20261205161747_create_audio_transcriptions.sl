# Migration: create_audio_transcriptions — songs sent from the editor to be
# written down by the transcriber (#1259, AudioTranscription), and the
# pieces of their sound (AudioTranscriptionPart) in SoliDB's blob store.

def up(db)
  db.create_collection("audio_transcriptions")
  db.create_index("audio_transcriptions", "idx_audio_transcriptions_user", ["user_id", "created_at"], {})
  db.create_index("audio_transcriptions", "idx_audio_transcriptions_state", ["state", "queued_at"], {})
  db.create_collection("audio_transcription_parts")
  db.create_index("audio_transcription_parts", "idx_audio_transcription_parts_of", ["transcription_id", "index"], {})
  db.create_collection("audio_transcription_sound", "blob")
end

def down(db)
  db.drop_collection("audio_transcription_sound")
  db.drop_collection("audio_transcription_parts")
  db.drop_collection("audio_transcriptions")
end
